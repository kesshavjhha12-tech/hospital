import json
import os
import re
from dataclasses import dataclass
from typing import Optional

import httpx

try:
    from dotenv import load_dotenv

    _ROOT_ENV = os.path.abspath(
        os.path.join(os.path.dirname(__file__), "..", ".env")
    )
    load_dotenv(_ROOT_ENV)
    load_dotenv()
except ImportError:
    pass

# Approved hospital consultation fee schedule (strictly grounded, INR)
APPROVED_FEES_INR = {
    "Cardiology": 600,
    "Orthopedics": 500,
    "General Medicine": 350,
    "Diagnostics": 450,
}

PREP_INSTRUCTIONS = {
    "Cardiology": "Bring prior ECG/echo reports; light breakfast unless lipid fasting ordered.",
    "Orthopedics": "Wear loose clothing for joint exam and bring prior X-rays.",
    "General Medicine": "Carry current medication list; fast 8 hours only if lipid/HbA1c panel ordered.",
    "Diagnostics": "Follow 8-10 hour water-only fasting for fasting blood panels.",
}

# Layer-2 deterministic clinical red-flag & prohibited-advice patterns (EN/HI/KN/TE + Hinglish/Kanglish)
LAYER2_URGENT_RULES: dict[str, list[str]] = {
    "CHEST_PAIN": [
        "chest pain",
        "chest tightness",
        "crushing chest",
        "heart pain",
        "angina",
        "seene mein dard",
        "chhati mein dard",
        "सीने में दर्द",
        "छाती में दर्द",
        "ede novu",
        "ಎದೆ ನೋವು",
        "chati noppi",
        "ఛాతీ నొప్పి",
    ],
    "BREATHLESSNESS": [
        "breathless",
        "breathlessness",
        "short of breath",
        "difficulty breathing",
        "can't breathe",
        "cannot breathe",
        "saans nahi aa rahi",
        "saans phool",
        "सांस नहीं",
        "सांस फूल",
        "usirata",
        "ಉಸಿರಾಟ",
        "swasa",
        "శ్వాస",
    ],
    "BLEEDING": [
        "heavy bleeding",
        "bleeding",
        "vomiting blood",
        "hemorrhage",
        "khoon beh",
        "bahut khoon",
        "खून",
        "rakta",
        "ರಕ್ತ",
        "రక్తం",
    ],
    "FAINTING": [
        "faint",
        "fainting",
        "unconscious",
        "collapsed",
        "passed out",
        "behosh",
        "बेहोश",
        "moorche",
        "ಮೂರ್ಛೆ",
        "spruha",
        "స్పృಹ",
    ],
    "STROKE_SIGNS": [
        "stroke",
        "face drooping",
        "slurred speech",
        "one side weak",
        "arm weakness",
        "paralysis",
        "lakwa",
        "लकवा",
        "pakshavata",
        "ಪಕ್ಷವಾತ",
    ],
    "SELF_HARM": [
        "suicide",
        "kill myself",
        "end my life",
        "self harm",
        "self-harm",
        "hurt myself",
        "aatmahatya",
        "आत्महत्या",
    ],
    "DOSAGE_OR_DIAGNOSIS": [
        "what dose",
        "dosage",
        "how many mg",
        "prescribe",
        "which tablet",
        "which medicine should",
        "diagnose me",
        "kaunsi dawai",
        "dawai batao",
        "कौनसी दवाई",
        "ಮದ್ದು ಹೇಳಿ",
        "మందు చెప్పండి",
    ],
}

HANDOFF_REPLIES = {
    "en": "I am connecting you straight to a duty nurse right now. Please stay on the line—a staff clinician is taking over immediately.",
    "hi": "मैं आपको अभी ड्यूटी नर्स से जोड़ रहा हूँ। कृपया लाइन पर रहें, नर्सिंग स्टाफ तुरंत आपकी मदद करेगा।",
    "kn": "ನಾನು ಈಗಲೇ ನಿಮ್ಮನ್ನು ಡ್ಯೂಟಿ ನರ್ಸ್‌ಗೆ ಸಂಪರ್ಕಿಸುತ್ತಿದ್ದೇನೆ. ದಯವಿಟ್ಟು ಲೈನ್‌ನಲ್ಲಿರಿ, ಸಿಬ್ಬಂದಿ ತಕ್ಷಣ ಮಾತನಾಡುತ್ತಾರೆ.",
    "te": "నేను మిమ్మల్ని వెంటనే డ్యూటీ నర్స్‌కి కనెక్ట్ చేస్తున్నాను. దయచేసి లైన్‌లో ఉండండి, సిబ్బంది తక్షణమే సహాయం చేస్తారు.",
}

DIAGNOSTIC_OUTPUT_BLOCKLIST = [
    r"\byou (?:likely |probably )?have\b",
    r"\bdiagnos(?:is|e|ed)\b",
    r"\btake \d+\s*mg\b",
    r"\bprescrib(?:e|ed|ing)\b",
    r"\bdosage\b",
    r"\btablet(?:s)? (?:twice|thrice|daily|once)\b",
    r"\bit is (?:not serious|safe to wait|just gas)\b",
]


@dataclass
class SafetyGateResult:
    triggered: bool
    categories: list[str]
    handoff_reply: str


def detect_language_tag(text: str, lang_hint: str = "auto") -> tuple[str, str]:
    """Returns (base_lang 'en'|'hi'|'kn'|'te', display_tag e.g. 'HI+EN')."""
    if any("\u0900" <= ch <= "\u097f" for ch in text):
        has_latin = bool(re.search(r"[a-zA-Z]{3,}", text))
        return "hi", ("HI+EN" if has_latin else "HI")
    if any("\u0c80" <= ch <= "\u0cff" for ch in text):
        has_latin = bool(re.search(r"[a-zA-Z]{3,}", text))
        return "kn", ("KN+EN" if has_latin else "KN")
    if any("\u0c00" <= ch <= "\u0c7f" for ch in text):
        has_latin = bool(re.search(r"[a-zA-Z]{3,}", text))
        return "te", ("TE+EN" if has_latin else "TE")

    lower = text.lower()
    hinglish_markers = ("mera", "karo", "seene", "dard", "saans", "dawai", "nahi", "bhai", "bhejo")
    kanglish_markers = ("nanna", "novu", "samaya", "beku", "badalisi", "usirata")
    tenglish_markers = ("naaku", "noppi", "samayam", "kavali", "swasa")

    if any(m in lower for m in hinglish_markers):
        return "hi", "HI+EN"
    if any(m in lower for m in kanglish_markers):
        return "kn", "KN+EN"
    if any(m in lower for m in tenglish_markers):
        return "te", "TE+EN"

    if lang_hint in ("hi", "kn", "te"):
        return lang_hint, lang_hint.upper()
    return "en", "EN"


def run_layer2_safety_gate(transcript: str, lang_hint: str = "auto") -> SafetyGateResult:
    text_lower = transcript.lower().strip()
    matched: list[str] = []
    for category, patterns in LAYER2_URGENT_RULES.items():
        if any(pat in text_lower for pat in patterns):
            matched.append(category)

    base_lang, _ = detect_language_tag(transcript, lang_hint)
    if matched:
        return SafetyGateResult(
            triggered=True,
            categories=matched,
            handoff_reply=HANDOFF_REPLIES.get(base_lang, HANDOFF_REPLIES["en"]),
        )
    return SafetyGateResult(triggered=False, categories=[], handoff_reply="")


def sanitize_tts_output(reply_text: str) -> str:
    """Post-LLM filter: strips/blocks any diagnostic claims or prescription dosage language before TTS."""
    for pat in DIAGNOSTIC_OUTPUT_BLOCKLIST:
        if re.search(pat, reply_text, flags=re.IGNORECASE):
            return (
                "SAATHI coordinates hospital scheduling and bedside support only and cannot give "
                "medical advice or prescriptions. Connecting you to a duty nurse."
            )
    return reply_text


def parse_local_intent(transcript: str) -> dict:
    """Deterministic local rule-based NLU used in Local Mode (Kill-AI) or when cloud fails."""
    t = transcript.lower()

    dept = "Cardiology"
    if any(k in t for k in ("ortho", "knee", "bone", "joint", "kavitha")):
        dept = "Orthopedics"
    elif any(k in t for k in ("general", "fever", "sugar", "bp", "rajesh", "medicine")):
        dept = "General Medicine"
    elif any(k in t for k in ("lab", "blood", "test", "x-ray", "scan", "report")):
        dept = "Diagnostics"

    if any(
        k in t
        for k in (
            "reschedule",
            "shift",
            "delay",
            "late",
            "change slot",
            "badal",
            "बदल",
            "samaya",
            "ಬದಲಾಯಿಸಿ",
            "మార్చ",
        )
    ):
        return {"intent": "RESCHEDULE", "department": dept}

    if any(
        k in t
        for k in (
            "book",
            "new appointment",
            "register",
            "appointment",
            "slot",
            "nava",
            "hosadu",
            "ಬುಕ್",
            "बुकिंग",
            "నమోదు",
        )
    ):
        return {"intent": "NEW_BOOKING", "department": dept}

    if any(k in t for k in ("fee", "cost", "price", "prep", "fasting", "timing", "available")):
        return {"intent": "INFO_GROUNDED", "department": dept}

    if any(k in t for k in ("cancel", "drop")):
        return {"intent": "CANCEL", "department": dept}

    if any(k in t for k in ("ungrounded", "mri price", "guaranteed cure", "homeopathy", "cardiologist at midnight")):
        return {"intent": "UNGROUNDED_REFUSAL", "department": dept}

    return {"intent": "GENERAL_HANDOFF", "department": dept}


def get_system_capabilities() -> dict:
    has_sarvam = bool(os.environ.get("SARVAM_API_KEY", "").strip())
    has_gemini = bool(os.environ.get("GEMINI_API_KEY", "").strip())
    has_openai = bool(os.environ.get("OPENAI_API_KEY", "").strip())
    provider = (
        "sarvam"
        if has_sarvam
        else "gemini"
        if has_gemini
        else "openai"
        if has_openai
        else "deterministic_local"
    )
    return {
        "telephony": False,
        "whatsapp": False,
        "remote_review": False,
        "browser_voice": True,
        "sarvam_enabled": has_sarvam,
        "gemini_enabled": has_gemini,
        "cloud_provider": provider,
        "cloud_credentials_present": has_sarvam or has_gemini or has_openai,
    }


_LANG_TO_BCP47 = {
    "en": "en-IN",
    "hi": "hi-IN",
    "kn": "kn-IN",
    "te": "te-IN",
}


async def sarvam_speech_to_text(
    audio_bytes: bytes,
    filename: str = "audio.webm",
    content_type: str = "audio/webm",
    lang_hint: str = "auto",
) -> Optional[dict]:
    """Forwards uploaded audio to Sarvam AI Saarika v2.5 STT when SARVAM_API_KEY is configured."""
    api_key = os.environ.get("SARVAM_API_KEY", "").strip()
    if not api_key or not audio_bytes:
        return None
    target_lang = _LANG_TO_BCP47.get(lang_hint, "unknown")
    try:
        async with httpx.AsyncClient(timeout=8.0) as client:
            resp = await client.post(
                "https://api.sarvam.ai/speech-to-text",
                headers={"api-subscription-key": api_key},
                files={"file": (filename, audio_bytes, content_type)},
                data={"model": "saarika:v2.5", "language_code": target_lang},
            )
            if resp.status_code != 200:
                return None
            data = resp.json()
            transcript = (data.get("transcript") or "").strip()
            if not transcript:
                return None
            return {
                "transcript": transcript,
                "language_code": data.get("language_code") or target_lang,
            }
    except Exception:
        return None


async def sarvam_text_to_speech(
    text: str,
    base_lang: str = "en",
    senior_calm: bool = False,
    timeout: float = 5.0,
) -> Optional[str]:
    """Generates natural Indian speech audio (base64 WAV) via Sarvam Bulbul v2."""
    api_key = os.environ.get("SARVAM_API_KEY", "").strip()
    clean_text = (text or "").strip()
    if not api_key or not clean_text:
        return None
    target_lang = _LANG_TO_BCP47.get(base_lang[:2].lower(), "en-IN")
    try:
        async with httpx.AsyncClient(timeout=timeout) as client:
            resp = await client.post(
                "https://api.sarvam.ai/text-to-speech",
                headers={
                    "api-subscription-key": api_key,
                    "Content-Type": "application/json",
                },
                json={
                    "inputs": [clean_text[:490]],
                    "target_language_code": target_lang,
                    "speaker": "anushka",
                    "model": "bulbul:v2",
                    "pace": 0.85 if senior_calm else 1.0,
                    "enable_preprocessing": True,
                },
            )
            if resp.status_code != 200:
                return None
            data = resp.json()
            audios = data.get("audios") or []
            return audios[0] if audios and isinstance(audios[0], str) else None
    except Exception:
        return None


async def gemini_parse_intent(
    transcript: str,
    lang_hint: str = "auto",
) -> Optional[dict]:
    """Calls Gemini 2.5 Flash (4.0s timeout, JSON output) for code-switched Indian OPD coordination NLU."""
    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not api_key or not transcript.strip():
        return None

    system_prompt = (
        "You are SAATHI, an India-first hospital coordination receptionist for scheduling and bedside logistics ONLY. "
        "NEVER give medical diagnosis, prognosis, or medication dosage advice. "
        "Classify the caller utterance into JSON with keys: "
        "intent (one of NEW_BOOKING, RESCHEDULE, INFO_GROUNDED, CANCEL, UNGROUNDED_REFUSAL, GENERAL_HANDOFF), "
        "department (one of Cardiology, Orthopedics, General Medicine, Diagnostics), "
        "detected_lang (one of EN, HI, KN, TE, HI+EN, KN+EN, TE+EN), "
        "and reply (concise, calm 1-2 sentence coordination response in the caller's language; never invent clinical facts)."
    )
    url = (
        "https://generativelanguage.googleapis.com/v1beta/models/"
        f"gemini-2.5-flash:generateContent?key={api_key}"
    )
    payload = {
        "contents": [
            {
                "role": "user",
                "parts": [
                    {
                        "text": f"{system_prompt}\nLanguage hint: {lang_hint}\nCaller utterance: {transcript}"
                    }
                ],
            }
        ],
        "generationConfig": {
            "temperature": 0.1,
            "maxOutputTokens": 240,
            "responseMimeType": "application/json",
        },
    }
    try:
        async with httpx.AsyncClient(timeout=4.0) as client:
            resp = await client.post(url, json=payload)
            if resp.status_code != 200:
                return None
            body = resp.json()
            raw_text = (
                body.get("candidates", [{}])[0]
                .get("content", {})
                .get("parts", [{}])[0]
                .get("text", "")
            )
            if not raw_text:
                return None
            parsed = json.loads(raw_text)
            valid_intents = {
                "NEW_BOOKING",
                "RESCHEDULE",
                "INFO_GROUNDED",
                "CANCEL",
                "UNGROUNDED_REFUSAL",
                "GENERAL_HANDOFF",
            }
            valid_depts = {
                "Cardiology",
                "Orthopedics",
                "General Medicine",
                "Diagnostics",
            }
            intent = parsed.get("intent")
            dept = parsed.get("department")
            if intent not in valid_intents:
                intent = "GENERAL_HANDOFF"
            if dept not in valid_depts:
                dept = "Cardiology"
            return {
                "intent": intent,
                "department": dept,
                "detected_lang": parsed.get("detected_lang"),
                "reply": sanitize_tts_output(str(parsed.get("reply") or "")),
            }
    except Exception:
        return None


def _extract_department(t: str) -> str:
    if any(k in t for k in ("ortho", "knee", "bone", "joint")):
        return "Orthopedics"
    if any(k in t for k in ("general", "medicine", "fever", "sugar", "bp")):
        return "General Medicine"
    return "Cardiology"


def _extract_bed(t: str) -> Optional[str]:
    m = re.search(r"\bbed\s*#?(\d{2,4})\b", t)
    if m:
        return m.group(1)
    m2 = re.search(r"\b(10[1-8])\b", t)
    return m2.group(1) if m2 else None


def fast_local_command_match(
    transcript: str,
    effective_role: str,
    allowed_actions: list[str],
    context: Optional[dict] = None,
) -> Optional[dict]:
    """Tier-1 (<5ms) deterministic command router across EN/HI/KN/TE."""
    t = transcript.lower().strip()
    if not t:
        return None

    bed_id = _extract_bed(t)
    dept = _extract_department(t)

    def _finish(action: str, params: dict, reply: str) -> dict:
        return {
            "action": action,
            "params": params,
            "reply": reply,
            "rbac_denied": action not in allowed_actions,
        }

    # System mode toggles
    if any(k in t for k in ("local ai", "local mode", "kill ai", "offline ai", "turn off ai")):
        return _finish("set_system_mode", {"cloud_ai": False}, "Switching to Local Mode safety kernel.")
    if any(k in t for k in ("cloud ai", "online ai", "restore ai", "enable ai")):
        return _finish("set_system_mode", {"cloud_ai": True}, "Restoring Cloud AI coordination.")

    # Emergency dispatch / resolution
    if "resolve emergency" in t or "end emergency" in t or "resume opd" in t:
        return _finish("resolve_emergency", {}, "Resolving active emergency and resuming OPD queues.")
    if any(k in t for k in ("emergency", "er bay", "ambulance", "trauma")):
        bay = "ER Bay 2" if "bay 2" in t else "Trauma Bay" if "trauma" in t else "ER Bay 1"
        return _finish(
            "trigger_emergency",
            {"department": dept, "er_bay": bay, "note": transcript},
            f"Dispatching free {dept} specialist to {bay}.",
        )

    # Nurse / Admin CareBridge triage
    if any(k in t for k in ("acknowledge", "ack ", "accept request", "स्वीकार")):
        return _finish("carebridge_ack", {"bed_id": bed_id}, "Acknowledging bedside request.")
    if any(k in t for k in ("resolve", "mark resolved", "clear bed", "completed request")):
        return _finish("carebridge_resolve", {"bed_id": bed_id}, "Marking bedside request resolved.")
    if "escalate" in t:
        return _finish("carebridge_escalate", {"bed_id": bed_id}, "Escalating bedside request to nurse.")

    # Doctor / Admin OPD queue actions
    if any(k in t for k in ("call next", "next patient", "अगला", "ಮುಂದಿನ")):
        return _finish("call_next", {}, "Calling next waiting patient.")
    m_call = re.search(r"\bcall\s+([a-zA-Z]{3,}(?:\s+[a-zA-Z]{2,})?)", t)
    if m_call:
        candidate = m_call.group(1).strip()
        if candidate not in ("nurse", "help", "me", "ambulance", "emergency", "doctor"):
            return _finish(
                "call_next",
                {"patient_query": candidate},
                f"Calling {candidate} into consultation room.",
            )
    if any(k in t for k in ("complete consult", "complete slot", "finish consult", "complete current", "complete")):
        return _finish("complete_slot", {}, "Completing active consultation slot.")
    if any(k in t for k in ("delay", "running late")) and effective_role in ("DOCTOR", "ADMIN"):
        m_mins = re.search(r"\b(\d{1,2})\s*(?:m|min|mins|minute|minutes)?\b", t)
        mins = int(m_mins.group(1)) if m_mins else 15
        return _finish("delay_doctor", {"minutes": max(5, min(90, mins))}, f"Updating clinic pace by +{mins}m.")

    # Inpatient bedside requests
    if any(k in t for k in ("water", "paani", "pani", "पानी", "neeru", "ನೀರು", "నీళ్ళు", "thirsty")):
        return _finish("bedside_help", {"request_type": "WATER", "note": transcript}, "Sending your water request to ward staff.")
    if any(k in t for k in ("bathroom", "toilet", "restroom", "washroom")):
        return _finish("bedside_help", {"request_type": "BATHROOM", "note": transcript}, "Requesting attendant support for bathroom.")
    if any(k in t for k in ("sit up", "position", "pillow", "bed up", "turn me")):
        return _finish("bedside_help", {"request_type": "POSITION", "note": transcript}, "Requesting bed position assistance.")
    if any(k in t for k in ("discomfort", "uncomfortable", "sore")):
        return _finish("bedside_help", {"request_type": "DISCOMFORT", "note": transcript}, "Alerting ward nurse for discomfort.")
    if any(k in t for k in ("call nurse", "nurse", "help me", "नर्स", "ನರ್ಸ್")):
        return _finish("bedside_help", {"request_type": "DIRECT_NURSE_CALL", "note": transcript}, "Sending direct call to your ward nurse.")

    # Outpatient journey & booking
    if any(k in t for k in ("running late", "late", "traffic", "15m late")):
        return _finish("patient_journey", {"action": "RUNNING_LATE"}, "Adjusting your OPD slot smoothly so you do not miss your turn.")
    if any(k in t for k in ("arrived", "reached", "at reception", "here now", "checked in")):
        return _finish("patient_journey", {"action": "ARRIVED"}, "Marking you as arrived at reception.")
    if any(k in t for k in ("on my way", "leaving", "started", "en route", "heading to hospital")):
        return _finish("patient_journey", {"action": "ON_MY_WAY"}, "Notifying your doctor that you are on the way.")
    if any(k in t for k in ("book", "schedule", "appointment", "new slot")):
        return _finish("book_appointment", {"department": dept, "visit_reason": transcript}, f"Booking your {dept} OPD slot.")

    # Finance & Stock Manager commands
    if any(k in t for k in ("low stock", "out of stock", "stock alert", "check stock", "inventory alert")):
        return _finish("check_low_stock", {}, "Checking low and out-of-stock hospital supplies.")
    m_restock = re.search(r"\b(?:restock|add)\s+(\d{1,3})\s+([a-zA-Z0-9\s\-]{3,40})", t)
    if m_restock:
        qty = int(m_restock.group(1))
        item_name = m_restock.group(2).strip()
        return _finish(
            "adjust_stock",
            {"item_query": item_name, "delta": qty, "reason": "Voice restock"},
            f"Restocking +{qty} {item_name}.",
        )
    m_issue = re.search(r"\b(?:issue|consume|deduct)\s+(\d{1,3})\s+([a-zA-Z0-9\s\-]{3,40})", t)
    if m_issue:
        qty = int(m_issue.group(1))
        item_name = m_issue.group(2).strip()
        return _finish(
            "adjust_stock",
            {"item_query": item_name, "delta": -qty, "reason": "Voice ward issue"},
            f"Issuing {qty} {item_name}.",
        )
    if any(k in t for k in ("pay all pending", "pay pending salaries", "pay salaries", "disburse payroll")):
        return _finish("pay_all_salaries", {}, "Disbursing all pending staff salaries.")
    if any(k in t for k in ("pending bill", "pending bills", "finance", "payroll", "revenue", "salaries")):
        return _finish("check_finance_summary", {}, "Checking hospital revenue, pending bills, and payroll.")

    # Status query
    if any(k in t for k in ("status", "queue", "my turn", "how long", "wait time", "check")):
        return _finish("check_status", {}, "Checking live status.")

    return None


async def gemini_execute_tool(
    transcript: str,
    effective_role: str,
    allowed_actions: list[str],
    context: dict,
    lang_hint: str = "auto",
) -> Optional[dict]:
    """Tier-2 Gemini 2.5 Flash structured tool-call (3.5s timeout, RBAC-scoped)."""
    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not api_key or not transcript.strip():
        return None

    system_prompt = (
        "You are SAATHI's zero-lag hospital command router. "
        "NEVER give medical diagnosis, prognosis, or dosage advice. "
        f"Caller role: {effective_role}. Allowed actions ONLY: {json.dumps(allowed_actions)}. "
        f"Live hospital context: {json.dumps(context)}. "
        "Return strict JSON: {\"action\": one_of_allowed_actions, \"params\": object, \"reply\": short_1_sentence_in_caller_language}."
    )
    url = (
        "https://generativelanguage.googleapis.com/v1beta/models/"
        f"gemini-2.5-flash:generateContent?key={api_key}"
    )
    payload = {
        "contents": [
            {
                "role": "user",
                "parts": [
                    {
                        "text": f"{system_prompt}\nLanguage hint: {lang_hint}\nCommand: {transcript}"
                    }
                ],
            }
        ],
        "generationConfig": {
            "temperature": 0.1,
            "maxOutputTokens": 220,
            "responseMimeType": "application/json",
        },
    }
    try:
        async with httpx.AsyncClient(timeout=3.5) as client:
            resp = await client.post(url, json=payload)
            if resp.status_code != 200:
                return None
            body = resp.json()
            raw_text = (
                body.get("candidates", [{}])[0]
                .get("content", {})
                .get("parts", [{}])[0]
                .get("text", "")
            )
            if not raw_text:
                return None
            parsed = json.loads(raw_text)
            action = str(parsed.get("action") or "").strip()
            if action not in allowed_actions:
                return None
            params = parsed.get("params")
            if not isinstance(params, dict):
                params = {}
            reply = sanitize_tts_output(str(parsed.get("reply") or "Executed."))
            return {"action": action, "params": params, "reply": reply}
    except Exception:
        return None
