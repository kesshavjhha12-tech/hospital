"use client";

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { saathiServerApi } from "@/lib/api";
import type { AuthUser, UserRole } from "@/types/saathi";

export const FALLBACK_OUTPATIENT: AuthUser = {
  id: "UH-2088",
  email: "ananya.uh2088@saathi.hospital",
  role: "PATIENT",
  name: "Ananya Sharma",
  title: "Patient · At Home (OPD)",
  department: "Cardiology",
  patient_id: 15,
  uhid: "UH-2088",
  bed_id: null,
  care_setting: "OUTPATIENT",
  ward: null,
};

export const FALLBACK_INPATIENT: AuthUser = {
  id: "UH-2041",
  email: "ramesh.uh2041@saathi.hospital",
  role: "PATIENT",
  name: "Ramesh Kumar",
  title: "Patient · In Bed 102 (Fasting)",
  department: "Cardiology",
  patient_id: 2,
  uhid: "UH-2041",
  bed_id: "102",
  care_setting: "INPATIENT",
  ward: "Ward 2",
};

export const FALLBACK_FINANCE: AuthUser = {
  id: "FIN-01",
  email: "vikram.finance@saathi.hospital",
  role: "FINANCE",
  inpatient: false,
  name: "Vikram Deshmukh",
  title: "Finance & Billing Head",
  department: "Finance & Payroll",
  care_setting: null,
  ward: "Accounts Wing",
};

export const FALLBACK_STOCK: AuthUser = {
  id: "STK-01",
  email: "suresh.stock@saathi.hospital",
  role: "STOCK",
  inpatient: false,
  name: "Suresh Nair",
  title: "In-House Stock & Pharmacy Manager",
  department: "Pharmacy & Stores",
  care_setting: null,
  ward: "Central Pharmacy",
};

export const FALLBACK_ROLES: Record<UserRole, AuthUser> = {
  ADMIN: {
    id: "OPS-01",
    email: "priya.nair@saathi.hospital",
    role: "ADMIN",
    inpatient: false,
    name: "Priya Nair",
    title: "Hospital Command Ops",
    department: "Operations",
    care_setting: null,
    ward: "Ward 2",
  },
  DOCTOR: {
    id: "DOC-01",
    email: "kavitha.rao@saathi.hospital",
    role: "DOCTOR",
    inpatient: false,
    name: "Dr. Kavitha Rao",
    title: "Attending Physician · Cardiology",
    department: "Cardiology",
    doctor_id: 1,
    care_setting: null,
    ward: "Consult 1",
  },
  NURSE: {
    id: "NUR-02",
    email: "meera.k@saathi.hospital",
    role: "NURSE",
    inpatient: false,
    name: "Nurse Priya Nair",
    title: "Ward 2 & CareBridge Nurse",
    department: "Inpatient Nursing",
    care_setting: null,
    ward: "Ward 2",
  },
  OUTPATIENT: FALLBACK_OUTPATIENT,
  INPATIENT: FALLBACK_INPATIENT,
  PATIENT: FALLBACK_OUTPATIENT,
  FINANCE: FALLBACK_FINANCE,
  STOCK: FALLBACK_STOCK,
};

export const FALLBACK_DEMO_ACCOUNTS: AuthUser[] = [
  FALLBACK_ROLES.ADMIN,
  FALLBACK_ROLES.DOCTOR,
  FALLBACK_ROLES.NURSE,
  FALLBACK_OUTPATIENT,
  FALLBACK_INPATIENT,
  FALLBACK_FINANCE,
  FALLBACK_STOCK,
];

const TAB_KEY = "saathi_tab_session";
const LAST_KEY = "saathi_last_session";

interface StoredSession {
  token: string | null;
  user: AuthUser;
}

interface AuthContextValue {
  user: AuthUser;
  token: string | null;
  ready: boolean;
  demoAccounts: AuthUser[];
  loginWithCredentials: (identifier: string, password: string) => Promise<AuthUser>;
  switchRole: (role: UserRole, accountId?: string) => Promise<AuthUser>;
  logoutToAdmin: () => void;
}

const AuthContext = createContext<AuthContextValue>({
  user: FALLBACK_ROLES.ADMIN,
  token: null,
  ready: false,
  demoAccounts: FALLBACK_DEMO_ACCOUNTS,
  loginWithCredentials: async () => FALLBACK_ROLES.ADMIN,
  switchRole: async () => FALLBACK_ROLES.ADMIN,
  logoutToAdmin: () => {},
});

function persistSession(session: StoredSession) {
  if (typeof window === "undefined") return;
  const serialized = JSON.stringify(session);
  try {
    window.sessionStorage.setItem(TAB_KEY, serialized);
    window.localStorage.setItem(LAST_KEY, serialized);
  } catch {
    // ignore storage errors
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser>(FALLBACK_ROLES.ADMIN);
  const [token, setToken] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [demoAccounts, setDemoAccounts] = useState<AuthUser[]>(FALLBACK_DEMO_ACCOUNTS);

  const switchRole = useCallback(
    async (role: UserRole, accountId?: string): Promise<AuthUser> => {
      try {
        const res = await saathiServerApi.authLogin({
          quick_role: role,
          account_id: accountId,
        });
        setUser(res.user);
        setToken(res.token);
        persistSession({ token: res.token, user: res.user });
        return res.user;
      } catch {
        const localUser =
          (accountId && FALLBACK_DEMO_ACCOUNTS.find((a) => a.id === accountId)) ||
          FALLBACK_ROLES[role];
        setUser(localUser);
        setToken(null);
        persistSession({ token: null, user: localUser });
        return localUser;
      }
    },
    []
  );

  const loginWithCredentials = useCallback(
    async (identifier: string, password: string): Promise<AuthUser> => {
      const res = await saathiServerApi.authLogin({ identifier, password });
      setUser(res.user);
      setToken(res.token);
      persistSession({ token: res.token, user: res.user });
      return res.user;
    },
    []
  );

  const logoutToAdmin = useCallback(() => {
    switchRole("ADMIN");
  }, [switchRole]);

  useEffect(() => {
    if (typeof window === "undefined") return;

    saathiServerApi
      .authDemoUsers()
      .then((res) => {
        if (Array.isArray(res.accounts) && res.accounts.length > 0) {
          setDemoAccounts(res.accounts);
        }
      })
      .catch(() => {
        // fallback demo accounts stay active if backend is starting up
      });

    const params = new URLSearchParams(window.location.search);
    const urlRole = params.get("role")?.toUpperCase();
    const urlAccount = params.get("account")?.toUpperCase() || undefined;
    if (
      urlRole === "ADMIN" ||
      urlRole === "DOCTOR" ||
      urlRole === "NURSE" ||
      urlRole === "OUTPATIENT" ||
      urlRole === "INPATIENT" ||
      urlRole === "PATIENT" ||
      urlRole === "FINANCE" ||
      urlRole === "STOCK"
    ) {
      // Tab-isolated role override for side-by-side live multi-tab demos
      switchRole(urlRole, urlAccount).finally(() => setReady(true));
      return;
    }

    try {
      const raw =
        window.sessionStorage.getItem(TAB_KEY) ||
        window.localStorage.getItem(LAST_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as StoredSession;
        const matchedAccount = parsed?.user?.id
          ? FALLBACK_DEMO_ACCOUNTS.find((a) => a.id === parsed.user.id)
          : undefined;
        if (parsed?.user?.role && matchedAccount) {
          setUser(matchedAccount);
          setToken(parsed.token || null);
          if (parsed.token) {
            saathiServerApi
              .authMe()
              .then((me) => {
                setUser(me.user);
                persistSession({ token: parsed.token || null, user: me.user });
              })
              .catch(() => {
                switchRole(matchedAccount.role, matchedAccount.id);
              });
          } else {
            switchRole(matchedAccount.role, matchedAccount.id);
          }
          setReady(true);
          return;
        }
      }
    } catch {
      // ignore invalid or stale session payload
    }

    switchRole("ADMIN").finally(() => setReady(true));
  }, [switchRole]);

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        ready,
        demoAccounts,
        loginWithCredentials,
        switchRole,
        logoutToAdmin,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
