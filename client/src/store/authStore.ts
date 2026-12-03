import { create } from 'zustand';
import { clearStudentSession, API_BASE_URL } from '../services/apiClient';
import { toast } from 'sonner';

interface AuthState {
    student: any;
    isAuthenticated: boolean;
    isLoading: boolean;
    unreadNotificationsCount: number;
    accessToken: string | null;
    deviceId: string | null;
    setAuth: (student: any, accessToken?: string, deviceId?: string, refreshToken?: string) => void;
    clearAuth: () => void;
    checkAuth: (isRetry?: boolean) => Promise<void>;
    setUnreadCount: (count: number) => void;
    refreshToken: () => Promise<boolean>;
    startHeartbeat: () => void;
    stopHeartbeat: () => void;
}

let heartbeatInterval: ReturnType<typeof setInterval> | null = null;
let tokenRefreshTimeout: ReturnType<typeof setTimeout> | null = null;
let lastHeartbeatAt = 0;

const _cached = (() => {
    try {
        const isAuth = localStorage.getItem('isStudentAuthenticated') === 'true';
        const raw = localStorage.getItem('studentData');
        const student = isAuth && raw ? JSON.parse(raw) : null;
        const accessToken = localStorage.getItem('accessToken');
        const deviceId = localStorage.getItem('deviceId');
        return { student, isAuthenticated: !!(isAuth && student), isLoading: false, accessToken, deviceId };
    } catch {
        return { student: null, isAuthenticated: false, isLoading: false, accessToken: null, deviceId: null };
    }
})();

function scheduleTokenRefresh(store: any) {
    if (tokenRefreshTimeout) clearTimeout(tokenRefreshTimeout);
    tokenRefreshTimeout = setTimeout(() => {
        store.getState().refreshToken();
    }, 12 * 60 * 1000);
}

export const useAuthStore = create<AuthState>((set, get) => ({
    ..._cached,
    unreadNotificationsCount: 0,

    setAuth: (student, accessToken?: string, deviceId?: string, refreshToken?: string) => {
        if (!student) {
            clearStudentSession();
            set({ student: null, isAuthenticated: false, isLoading: false, accessToken: null, deviceId: null });
        } else {
            localStorage.setItem('isStudentAuthenticated', 'true');
            localStorage.setItem('studentData', JSON.stringify(student));
            if (student.sessionToken) {
                localStorage.setItem('studentSessionToken', student.sessionToken);
            }
            if (accessToken) {
                localStorage.setItem('accessToken', accessToken);
            }
            if (refreshToken) {
                localStorage.setItem('refreshToken', refreshToken);
            }
            if (deviceId) {
                localStorage.setItem('deviceId', deviceId);
            }
            set({
                student,
                isAuthenticated: true,
                isLoading: false,
                accessToken: accessToken || get().accessToken,
                deviceId: deviceId || get().deviceId
            });

            get().startHeartbeat();
            if (accessToken) {
                scheduleTokenRefresh({ getState: get });
            }
        }
    },

    clearAuth: async () => {
        get().stopHeartbeat();
        if (tokenRefreshTimeout) clearTimeout(tokenRefreshTimeout);
        try {
            const token = localStorage.getItem('accessToken');
            await fetch(`${API_BASE_URL}/auth/logout`, {
                method: 'POST',
                credentials: 'include',
                headers: {
                    'Content-Type': 'application/json',
                    ...(token ? { 'Authorization': `Bearer ${token}` } : {})
                },
                body: JSON.stringify({ refreshToken: localStorage.getItem('refreshToken') || undefined })
            });
        } catch (e) { }
        clearStudentSession();
        set({ student: null, isAuthenticated: false, accessToken: null, deviceId: null });
    },

    checkAuth: async (isRetry = false) => {
        try {
            const token = localStorage.getItem('accessToken');
            const headers: Record<string, string> = {};
            if (token) headers['Authorization'] = `Bearer ${token}`;

            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 6000); // 6s max timeout for auth check

            const response = await fetch(`${API_BASE_URL}/me`, { headers, signal: controller.signal });
            clearTimeout(timeoutId);

            if (response.ok) {
                const data = await response.json();
                localStorage.setItem('isStudentAuthenticated', 'true');
                localStorage.setItem('studentData', JSON.stringify(data.student));
                if (!localStorage.getItem('studentSessionToken')) {
                    localStorage.setItem('studentSessionToken', 'legacy-cookie-session');
                }
                set({ student: data.student, isAuthenticated: true, isLoading: false });
                get().startHeartbeat();
            } else if (response.status === 401 || response.status === 403) {
                const data = await response.json().catch(() => ({}));
                if (data.code === 'TOKEN_EXPIRED' && !isRetry) {
                    const refreshed = await get().refreshToken();
                    if (refreshed) {
                        return get().checkAuth(true); // retry only ONCE
                    }
                }
                clearStudentSession();
                set({ student: null, isAuthenticated: false, isLoading: false, accessToken: null, deviceId: null });
                const isCurrentPageAdmin = typeof window !== 'undefined' && (
                    window.location.hash.startsWith('#/admin') || 
                    window.location.pathname.startsWith('/admin')
                );
                if (!isCurrentPageAdmin && (data.code === 'DEVICE_UNLINKED' || data.code === 'USER_BLOCKED' || data.code === 'ANOTHER_DEVICE')) {
                    if (window.location.hash !== '#/student-login') {
                        window.location.hash = '#/student-login';
                    }
                    toast.error(data.error || 'Your session has ended. Please login again.', { duration: 6000 });
                }
            } else {
                set((s) => ({ ...s, isLoading: false }));
            }
        } catch {
            set((s) => ({ ...s, isLoading: false }));
        }
    },

    refreshToken: async () => {
        try {
            const response = await fetch(`${API_BASE_URL}/auth/refresh`, {
                method: 'POST',
                credentials: 'include',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ refreshToken: localStorage.getItem('refreshToken') || undefined })
            });

            if (response.ok) {
                const data = await response.json();
                localStorage.setItem('accessToken', data.accessToken);
                if (data.refreshToken) {
                    localStorage.setItem('refreshToken', data.refreshToken);
                }
                set({ accessToken: data.accessToken });
                scheduleTokenRefresh({ getState: get });
                return true;
            }
            return false;
        } catch {
            return false;
        }
    },

    startHeartbeat: () => {
        if (heartbeatInterval) clearInterval(heartbeatInterval);

        const doHeartbeat = async () => {
            const isCurrentPageAdmin = typeof window !== 'undefined' && (
                window.location.hash.startsWith('#/admin') || 
                window.location.pathname.startsWith('/admin')
            );
            if (isCurrentPageAdmin) {
                return;
            }

            const state = get();
            if (!state.isAuthenticated || !state.student) return;

            try {
                const token = localStorage.getItem('accessToken');
                const headers: Record<string, string> = { 'Content-Type': 'application/json' };
                if (token) headers['Authorization'] = `Bearer ${token}`;

                const response = await fetch(`${API_BASE_URL}/heartbeat`, {
                    method: 'POST',
                    headers,
                    body: JSON.stringify({
                        deviceId: state.deviceId,
                        studentId: state.student?.id || state.student?._id
                    })
                });

                const data = await response.json();

                if (!data.valid) {
                    if (data.reason === 'another_device' || data.reason === 'not_authenticated' || data.reason === 'device_unlinked' || data.reason === 'user_blocked') {
                        get().clearAuth();
                        const isCurrentPageAdminNow = typeof window !== 'undefined' && (
                            window.location.hash.startsWith('#/admin') || 
                            window.location.pathname.startsWith('/admin')
                        );
                        if (!isCurrentPageAdminNow) {
                            if (window.location.hash !== '#/student-login') {
                                window.location.hash = '#/student-login';
                            }
                            const msg = data.message || (data.reason === 'device_unlinked' 
                                ? 'Your device has been unlinked by administrator. Please login again.' 
                                : 'Your session has ended. Please login again.');
                            toast.error(msg, { duration: 6000 });
                        }
                    }
                } else if (data.latestNotificationTime) {
                    const lastSeenStr = localStorage.getItem('lastSeenNotifications');
                    const lastSeen = lastSeenStr ? parseInt(lastSeenStr, 10) : 0;
                    if (data.latestNotificationTime > lastSeen) {
                        set({ unreadNotificationsCount: 1 });
                    } else {
                        set({ unreadNotificationsCount: 0 });
                    }
                }

                if (data.contentVersion) {
                    const lastVersion = (window as any).__last_content_version__ || 0;
                    if (data.contentVersion !== lastVersion && lastVersion !== 0) {
                        (window as any).__last_content_version__ = data.contentVersion;
                        window.dispatchEvent(new CustomEvent('app:content-updated', { detail: { version: data.contentVersion } }));
                    } else if (lastVersion === 0) {
                        (window as any).__last_content_version__ = data.contentVersion;
                    }
                }
            } catch (e) { }
        };

        doHeartbeat();
        lastHeartbeatAt = Date.now();
        heartbeatInterval = setInterval(() => {
            if (typeof document !== 'undefined' && document.hidden) return;
            lastHeartbeatAt = Date.now();
            doHeartbeat();
        }, 90000);

        if (typeof window !== 'undefined' && !(window as any).__heartbeat_listeners__) {
            (window as any).__heartbeat_listeners__ = true;
            window.addEventListener('focus', () => {
                const isCurrentPageAdmin = (
                    window.location.hash.startsWith('#/admin') || 
                    window.location.pathname.startsWith('/admin')
                );
                if (!isCurrentPageAdmin && get().isAuthenticated && Date.now() - lastHeartbeatAt >= 30000) {
                    lastHeartbeatAt = Date.now();
                    doHeartbeat();
                }
            });
            window.addEventListener('storage', (e) => {
                if (e.key === 'isStudentAuthenticated' && e.newValue !== 'true') {
                    get().clearAuth();
                    const isCurrentPageAdmin = (
                        window.location.hash.startsWith('#/admin') || 
                        window.location.pathname.startsWith('/admin')
                    );
                    if (!isCurrentPageAdmin) {
                        if (window.location.hash !== '#/student-login') {
                            window.location.hash = '#/student-login';
                        }
                    }
                }
            });
        }
    },

    stopHeartbeat: () => {
        if (heartbeatInterval) {
            clearInterval(heartbeatInterval);
            heartbeatInterval = null;
        }
    },

    setUnreadCount: (count: number) => set({ unreadNotificationsCount: count })
}));

if (typeof window !== 'undefined') {
    (window as any).__authStore__ = useAuthStore;
    const isCurrentPageAdmin = window.location.hash.startsWith('#/admin') || window.location.pathname.startsWith('/admin');
    if (_cached.isAuthenticated && !isCurrentPageAdmin) {
        setTimeout(() => {
            useAuthStore.getState().startHeartbeat();
        }, 50);
    }
}
