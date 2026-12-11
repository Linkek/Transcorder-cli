import { request } from './client'

export interface AuthStatus {
  authenticated: boolean;
  username: string | null;
  localAllow: boolean;
}

export const getAuthStatus = () => request<AuthStatus>('/auth/status');
export const login = (username: string, password: string) =>
  request<{ ok: boolean; username: string }>('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username, password }),
  });
export const logout = () =>
  request<{ ok: boolean }>('/auth/logout', { method: 'POST' });
