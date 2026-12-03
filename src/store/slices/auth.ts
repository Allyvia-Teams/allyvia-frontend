import { createSlice, createAsyncThunk, PayloadAction } from '@reduxjs/toolkit';
import axiosServices from 'utils/axios';
import { jwtDecode } from 'jwt-decode';
import { getAccessToken, getRefreshToken, setTokens, clearAllAuthStorage, setRoleId, clearRoleId } from 'utils/authStorage';
import { clearKioskSession } from 'store/kioskSlice';
import {
  clearAdminSession,
  readAdminSession,
  restoreAdminSession,
  restoreIfImpersonationExpired,
  flagImpersonationEnded
} from 'features/impersonation/session';

// Prefer "member" (case-insensitive). Fallback to the first role.
const pickDefaultRole = (roles: any[]) => roles?.find((r) => String(r.role_type).toLowerCase() === 'member') || roles?.[0] || null;

export interface User {
  id: string;
  email: string;
  first_name?: string;
  last_name?: string;
  email_verified?: boolean;
}

export interface Role {
  id: string;
  company_id: string;
  company_name: string;
  role_type: 'owner' | 'admin' | 'manager' | 'member' | 'viewer';
  role_display: string;
  permissions?: string[];
  module_permissions?: Partial<
    Record<'inventory' | 'clock' | 'pos' | 'finance' | 'crm' | 'calendar' | 'documents' | 'analytics' | 'insights', boolean>
  >;
  /** "all", or a list of Location id strings. Only the kiosk role (K1's kiosk_role) carries it; GET /role/ does not. */
  location_access?: 'all' | string[];
}

interface AuthState {
  isLoading: boolean;
  isLoggedIn: boolean;
  isInitialized: boolean;
  user: User | null;
  roles: Role[];
  currentRole: Role | null;
  error: string | null;
  mustChangePassword: boolean;
  pending2fa: { token: string; email: string } | null;
}

const initialState: AuthState = {
  isLoading: false,
  isLoggedIn: false,
  isInitialized: false,
  user: null,
  roles: [],
  currentRole: null,
  error: null,
  mustChangePassword: false,
  pending2fa: null
};

function verifyToken(token: string): boolean {
  try {
    const { exp } = jwtDecode<{ exp: number }>(token);
    return exp * 1000 > Date.now();
  } catch {
    return false;
  }
}

async function fetchUserData() {
  const isMockMode = import.meta.env.VITE_USE_MOCK_API === 'true';

  if (isMockMode) {
    // Mock API uses /auth/me/
    const { data } = await axiosServices.get('/auth/me/');
    const { roles = [], ...user } = data;
    return { user, roles: Array.isArray(roles) ? roles : [] };
  } else {
    // Real backend uses separate endpoints
    const [userResponse, rolesResponse] = await Promise.all([axiosServices.get('/user/profile/'), axiosServices.get('/role/')]);

    return {
      user: userResponse.data,
      roles: Array.isArray(rolesResponse.data) ? rolesResponse.data : []
    };
  }
}

// `failed`: storage was unusable, as opposed to simply holding no session.
interface InitializeResult {
  isAuthenticated: boolean;
  user?: User;
  roles?: Role[];
  failed?: boolean;
}

export const initializeAuth = createAsyncThunk('auth/initialize', async (_, { rejectWithValue }) => {
  // An impersonation whose hour ran out while the tab was closed: restore the
  // superuser before trying tokens that can no longer work.
  restoreIfImpersonationExpired();

  let result = await initializeFromStorage();
  // The impersonation tokens were refused for any other reason (revoked by a
  // stop in another tab, say). clearAllAuthStorage leaves the parked session
  // alone, so the superuser's own can still be tried.
  if (!result.isAuthenticated && readAdminSession() && restoreAdminSession()) {
    flagImpersonationEnded();
    result = await initializeFromStorage();
  }
  if (result.failed) return rejectWithValue('Authentication failed');
  return result;
});

async function initializeFromStorage(): Promise<InitializeResult> {
  try {
    const accessToken = getAccessToken();
    const refreshToken = getRefreshToken();

    if (accessToken) {
      const isMockMode = import.meta.env.VITE_USE_MOCK_API === 'true';
      const isTokenValid = isMockMode ? true : verifyToken(accessToken);

      if (isTokenValid) {
        axiosServices.defaults.headers.common.Authorization = `Bearer ${accessToken}`;

        const { user, roles } = await fetchUserData();

        return {
          isAuthenticated: true,
          user,
          roles
        };
      }
    }

    if (refreshToken) {
      try {
        const { data: refreshData } = await axiosServices.post('/auth/refresh/', {
          refresh: refreshToken
        });

        setTokens(refreshData.access, refreshData.refresh);
        axiosServices.defaults.headers.common.Authorization = `Bearer ${refreshData.access}`;

        const { user, roles } = await fetchUserData();

        return {
          isAuthenticated: true,
          user,
          roles
        };
      } catch {
        // Refresh failed, user needs to login again
        clearAllAuthStorage();
        delete axiosServices.defaults.headers.common.Authorization;
        return { isAuthenticated: false };
      }
    }

    clearAllAuthStorage();
    delete axiosServices.defaults.headers.common.Authorization;
    return { isAuthenticated: false };
  } catch {
    clearAllAuthStorage();
    delete axiosServices.defaults.headers.common.Authorization;
    return { isAuthenticated: false, failed: true };
  }
}

export const registerAsync = createAsyncThunk(
  'auth/register',
  async (
    {
      email,
      password,
      passwordConfirm,
      firstName,
      lastName,
      companyName,
      locationLat,
      locationLng,
      addressLine1,
      city,
      state,
      postalCode,
      country
    }: {
      email: string;
      password: string;
      passwordConfirm: string;
      firstName: string;
      lastName: string;
      companyName: string;
      locationLat?: number;
      locationLng?: number;
      addressLine1?: string;
      city?: string;
      state?: string;
      postalCode?: string;
      country?: string;
    },
    { rejectWithValue }
  ) => {
    try {
      const { data: registerData } = await axiosServices.post('/auth/register/', {
        email,
        password,
        password_confirm: passwordConfirm,
        first_name: firstName,
        last_name: lastName,
        company_name: companyName,
        location_lat: locationLat,
        location_lon: locationLng,
        // Address components from the Google Places result. Each is optional;
        // backend treats empty string / missing as null.
        ...(addressLine1 ? { address_line1: addressLine1 } : {}),
        ...(city ? { city } : {}),
        ...(state ? { state } : {}),
        ...(postalCode ? { postal_code: postalCode } : {}),
        ...(country ? { country } : {})
      });

      if (registerData.requires_verification) {
        if (registerData.viewer_credentials) {
          sessionStorage.setItem('viewer_credentials', JSON.stringify(registerData.viewer_credentials));
        }

        if (registerData.company) {
          sessionStorage.setItem('company_info', JSON.stringify(registerData.company));
        }

        return {
          requiresVerification: true,
          email: registerData.email,
          message: registerData.message,
          viewer_credentials: registerData.viewer_credentials,
          company: registerData.company,
          existingUnverified: registerData.existing_unverified || false
        };
      }

      const { access, refresh, viewer_credentials, company } = registerData;

      if (access && refresh) {
        setTokens(access, refresh);
        axiosServices.defaults.headers.common.Authorization = `Bearer ${access}`;

        if (viewer_credentials) {
          sessionStorage.setItem('viewer_credentials', JSON.stringify(viewer_credentials));
        }

        const { user, roles } = await fetchUserData();
        return { user, roles, company, viewer_credentials, requiresVerification: false };
      }

      throw new Error('Invalid registration response from server');
    } catch (error: any) {
      let errorMessage = 'Registration failed';

      // The error might be the response data itself (from fetchUserData rejection)
      if (error.non_field_errors) {
        errorMessage = Array.isArray(error.non_field_errors) ? error.non_field_errors.join(', ') : error.non_field_errors;
      } else if (error.response?.data) {
        // Standard axios error with response
        const data = error.response.data;

        if (data.non_field_errors) {
          errorMessage = Array.isArray(data.non_field_errors) ? data.non_field_errors.join(', ') : data.non_field_errors;
        } else if (data.error) {
          errorMessage = data.error;
        } else if (data.message) {
          errorMessage = data.message;
        } else if (data.detail) {
          errorMessage = data.detail;
        } else {
          // Handle field-specific errors (e.g., {email: ["error"], password: ["error"]})
          const fieldErrors = Object.entries(data)
            .filter(([key, value]) => Array.isArray(value))
            .map(([key, errors]) => `${key}: ${(errors as string[]).join(', ')}`)
            .join('; ');

          if (fieldErrors) {
            errorMessage = fieldErrors;
          }
        }
      } else if (error.message) {
        // Network error or other non-response error
        errorMessage = error.message;
      } else if (typeof error === 'object' && error !== null) {
        // Handle field-specific errors if error is the data object itself
        const fieldErrors = Object.entries(error)
          .filter(([key, value]) => Array.isArray(value))
          .map(([key, errors]) => `${key}: ${(errors as string[]).join(', ')}`)
          .join('; ');

        if (fieldErrors) {
          errorMessage = fieldErrors;
        }
      }

      return rejectWithValue(errorMessage);
    }
  }
);

export const loginAsync = createAsyncThunk(
  'auth/login',
  async ({ email, password }: { email: string; password: string }, { rejectWithValue }) => {
    try {
      const { data: loginData } = await axiosServices.post('/auth/login/', {
        email,
        password
      });

      // If the account has 2FA enabled, the backend returns a short-lived
      // 2fa_token and NO access/refresh tokens. The caller must complete
      // the flow via verifyTwoFactorLoginAsync.
      if (loginData.requires_2fa === true && loginData['2fa_token']) {
        return {
          requires2fa: true as const,
          twofaToken: loginData['2fa_token'] as string,
          email: (loginData.email as string) || email
        };
      }

      const { access, refresh } = loginData;

      if (!access || !refresh) {
        throw new Error('Invalid response: missing tokens');
      }

      setTokens(access, refresh);
      axiosServices.defaults.headers.common.Authorization = `Bearer ${access}`;

      // Handle the actual response structure from your backend
      const user = {
        id: loginData.user_id,
        email: loginData.email,
        first_name: loginData.first_name || '',
        last_name: loginData.last_name || '',
        email_verified: loginData.email_verified || false
      };

      // Fetch roles
      const { data: rolesData } = await axiosServices.get('/role/');

      return {
        requires2fa: false as const,
        user,
        roles: Array.isArray(rolesData) ? rolesData : [],
        mustChangePassword: loginData.must_change_password || false
      };
    } catch (error: any) {
      let errorMessage = 'Invalid email or password';

      // The error might be the response data itself
      if (error.non_field_errors) {
        errorMessage = Array.isArray(error.non_field_errors) ? error.non_field_errors.join(', ') : error.non_field_errors;
      } else if (error.response?.data) {
        const data = error.response.data;

        // Handle different error formats from Django
        if (data.non_field_errors) {
          errorMessage = Array.isArray(data.non_field_errors) ? data.non_field_errors.join(', ') : data.non_field_errors;
        } else if (data.error) {
          errorMessage = data.error;
        } else if (data.message) {
          errorMessage = data.message;
        } else if (data.detail) {
          errorMessage = data.detail;
        }
      } else if (error.message) {
        errorMessage = error.message;
      }

      return rejectWithValue(errorMessage);
    }
  }
);

export const verifyTwoFactorLoginAsync = createAsyncThunk(
  'auth/verifyTwoFactorLogin',
  async ({ twofaToken, code }: { twofaToken: string; code: string }, { rejectWithValue }) => {
    try {
      const { data: loginData } = await axiosServices.post('/auth/2fa/verify-login/', {
        '2fa_token': twofaToken,
        code
      });

      const { access, refresh } = loginData;
      if (!access || !refresh) {
        throw new Error('Invalid 2FA verification response');
      }

      setTokens(access, refresh);
      axiosServices.defaults.headers.common.Authorization = `Bearer ${access}`;

      const user = {
        id: loginData.user_id,
        email: loginData.email,
        first_name: loginData.first_name || '',
        last_name: loginData.last_name || '',
        email_verified: loginData.email_verified || false
      };

      const { data: rolesData } = await axiosServices.get('/role/');

      return {
        user,
        roles: Array.isArray(rolesData) ? rolesData : [],
        mustChangePassword: loginData.must_change_password || false
      };
    } catch (error: any) {
      let errorMessage = 'Invalid verification code';
      const data = error?.response?.data;
      if (data) {
        if (data.detail) errorMessage = data.detail;
        else if (data.error) errorMessage = data.error;
        else if (data.non_field_errors) {
          errorMessage = Array.isArray(data.non_field_errors) ? data.non_field_errors.join(', ') : data.non_field_errors;
        }
      } else if (error?.message) {
        errorMessage = error.message;
      }
      return rejectWithValue(errorMessage);
    }
  }
);

export const changePasswordAsync = createAsyncThunk(
  'auth/changePassword',
  async ({ password, passwordConfirm }: { password: string; passwordConfirm: string }, { rejectWithValue }) => {
    try {
      const { data } = await axiosServices.post('/auth/change-password/', {
        password,
        password_confirm: passwordConfirm
      });

      return data;
    } catch (error: any) {
      let errorMessage = 'Failed to change password. Please try again.';

      if (error.response?.data) {
        const data = error.response.data;
        if (data.non_field_errors) {
          errorMessage = Array.isArray(data.non_field_errors) ? data.non_field_errors.join(', ') : data.non_field_errors;
        } else if (data.error) {
          errorMessage = data.error;
        } else if (data.message) {
          errorMessage = data.message;
        }
      }

      return rejectWithValue(errorMessage);
    }
  }
);

export const logoutAsync = createAsyncThunk('auth/logout', async (_, { dispatch }) => {
  try {
    // Revoke the refresh token server-side (ALL-37).
    //
    // This used to post an empty body, on the assumption that the server would
    // find an HttpOnly `refresh` cookie. It does not: this client keeps both
    // tokens in localStorage (see authStorage.ts), so there was no cookie and
    // nothing was revoked — logging out cleared local state while the refresh
    // token stayed valid for its full lifetime.
    //
    // The backend accepts the token from the body OR the cookie, and always
    // answers 204, so this stays correct through the planned move to the
    // cookie flow (docs/adr-refresh-token-storage.md in the backend repo).
    const refresh = getRefreshToken();
    // Signing out from inside an impersonation closes it (audit row) and ends
    // the superuser's own session too: "sign out" means nobody stays signed in.
    const admin = readAdminSession();
    if (admin) {
      await axiosServices.post('/auth/impersonate/stop/', refresh ? { refresh } : {}).catch(() => {});
      await axiosServices.post('/auth/logout/', { refresh: admin.refresh }).catch(() => {});
    }
    await axiosServices.post('/auth/logout/', refresh ? { refresh } : {});
  } catch {
    // Best-effort: ignore network errors
  }
  clearAdminSession();
  clearAllAuthStorage();
  // An unlocked kiosk must not outlive the account it runs under: the next
  // person to sign in on this browser would skip the PIN.
  dispatch(clearKioskSession());
  delete axiosServices.defaults.headers.common.Authorization;
  return null;
});

export const refreshTokenAsync = createAsyncThunk('auth/refreshToken', async (_, { rejectWithValue }) => {
  try {
    const refreshToken = getRefreshToken();

    if (!refreshToken) {
      throw new Error('No refresh token');
    }

    const { data } = await axiosServices.post('/auth/refresh/', {
      refresh: refreshToken
    });

    setTokens(data.access, data.refresh);
    axiosServices.defaults.headers.common.Authorization = `Bearer ${data.access}`;

    return {
      access: data.access,
      refresh: data.refresh
    };
  } catch {
    clearAllAuthStorage();
    delete axiosServices.defaults.headers.common.Authorization;
    return rejectWithValue('Token refresh failed');
  }
});

export const switchRole = createAsyncThunk('auth/switchRole', async (roleId: string, { getState }) => {
  const state = getState() as { auth: AuthState };
  const role = state.auth.roles.find((r) => r.id === roleId);

  if (role) {
    setRoleId(role.id);
    localStorage.setItem('currentRoleId', role.id);
  }

  return role;
});

export const refreshRoles = createAsyncThunk<Role[], void, { state: { kiosk?: { token: string | null } }; rejectValue: string }>(
  'auth/refreshRoles',
  async (_, { rejectWithValue }) => {
    try {
      // Mock and real backends both serve /role/.
      const { data } = await axiosServices.get('/role/');
      return (data || []) as Role[];
    } catch (error: any) {
      let errorMessage = 'Failed to refresh roles';

      if (error.response?.data?.detail) {
        errorMessage = error.response.data.detail;
      } else if (error.message) {
        errorMessage = error.message;
      }

      return rejectWithValue(errorMessage);
    }
  },
  {
    // With a kiosk token on the device every request is judged as the kiosk
    // employee (K2): /role/ would return THEIR roles and replace the owner's.
    condition: (_, { getState }) => !getState().kiosk?.token
  }
);

const authSlice = createSlice({
  name: 'auth',
  initialState,
  reducers: {
    setCurrentRole: (state, action: PayloadAction<Role>) => {
      state.currentRole = action.payload;
      setRoleId(action.payload.id);
      localStorage.setItem('currentRoleId', action.payload.id);
    },
    clearError: (state) => {
      state.error = null;
    },
    loginSuccess: (state, action: PayloadAction<{ user: User; roles: Role[]; access: string; refresh: string }>) => {
      state.isLoggedIn = true;
      state.isInitialized = true;
      state.user = action.payload.user;
      state.roles = action.payload.roles;
      state.isLoading = false;
      setTokens(action.payload.access, action.payload.refresh);
      axiosServices.defaults.headers.common.Authorization = `Bearer ${action.payload.access}`;

      if (action.payload.roles.length > 0) {
        const savedRoleId = localStorage.getItem('currentRoleId');
        const role = savedRoleId ? action.payload.roles.find((r) => r.id === savedRoleId) : null;
        state.currentRole = role || action.payload.roles[0];

        if (state.currentRole) {
          setRoleId(state.currentRole.id);
        }
      }
    }
  },
  extraReducers: (builder) => {
    builder
      .addCase(initializeAuth.pending, (state) => {
        state.isLoading = true;
        state.error = null;
      })
      .addCase(initializeAuth.fulfilled, (state, action) => {
        state.isLoading = false;
        state.isInitialized = true;

        if (action.payload.isAuthenticated) {
          state.isLoggedIn = true;
          state.user = action.payload.user!;
          state.roles = action.payload.roles!;

          // Restore mustChangePassword from localStorage
          const storedMustChangePassword = localStorage.getItem('mustChangePassword') === 'true';
          state.mustChangePassword = storedMustChangePassword;

          // If must change password, don't set as logged in
          if (storedMustChangePassword) {
            state.isLoggedIn = false;
          }

          if (action.payload.roles && Array.isArray(action.payload.roles) && action.payload.roles.length > 0) {
            const roles = action.payload.roles as Role[];
            const storedRoleId = localStorage.getItem('currentRoleId');
            const storedRole = storedRoleId ? roles.find((r: Role) => r.id === storedRoleId) : null;

            // If we already had a stored role, keep it. Otherwise prefer "member".
            const chosen = storedRole || (pickDefaultRole(roles) as Role | null);

            state.currentRole = chosen;
            if (chosen) {
              localStorage.setItem('currentRoleId', chosen.id);
              setRoleId(chosen.id); // ensures axios sends X-Role-ID after refresh
            }
          }
        } else {
          state.isLoggedIn = false;
          state.user = null;
          state.roles = [];
          state.currentRole = null;
          state.mustChangePassword = false; // Reset only when not authenticated
          localStorage.removeItem('mustChangePassword'); // Clean up localStorage
        }
      })
      .addCase(initializeAuth.rejected, (state, action) => {
        state.isLoading = false;
        state.isInitialized = true;
        state.isLoggedIn = false;
        state.user = null;
        state.roles = [];
        state.currentRole = null;
        state.error = action.payload as string;
      })
      .addCase(loginAsync.pending, (state) => {
        state.isLoading = true;
        state.error = null;
      })
      .addCase(loginAsync.fulfilled, (state, action) => {
        state.isLoading = false;
        // 2FA path: no tokens set yet, caller navigates to the verify page.
        if (action.payload.requires2fa) {
          state.pending2fa = { token: action.payload.twofaToken, email: action.payload.email };
          return;
        }
        state.pending2fa = null;
        state.isLoggedIn = !action.payload.mustChangePassword; // Don't set logged in if must change password
        state.isInitialized = true;
        state.user = action.payload.user;
        state.roles = action.payload.roles;
        state.mustChangePassword = action.payload.mustChangePassword;

        // Store mustChangePassword in localStorage so it persists across app reloads
        if (action.payload.mustChangePassword) {
          localStorage.setItem('mustChangePassword', 'true');
        } else {
          localStorage.removeItem('mustChangePassword');
        }

        if (Array.isArray(action.payload.roles) && action.payload.roles.length > 0) {
          const chosen = pickDefaultRole(action.payload.roles) as Role | null;
          state.currentRole = chosen;
          if (chosen) {
            localStorage.setItem('currentRoleId', chosen.id);
            setRoleId(chosen.id);
          }
        }
      })
      .addCase(loginAsync.rejected, (state, action) => {
        state.isLoading = false;
        state.error = action.payload as string;
      })
      .addCase(verifyTwoFactorLoginAsync.pending, (state) => {
        state.isLoading = true;
        state.error = null;
      })
      .addCase(verifyTwoFactorLoginAsync.fulfilled, (state, action) => {
        state.isLoading = false;
        state.pending2fa = null;
        state.isLoggedIn = !action.payload.mustChangePassword;
        state.isInitialized = true;
        state.user = action.payload.user;
        state.roles = action.payload.roles;
        state.mustChangePassword = action.payload.mustChangePassword;

        if (action.payload.mustChangePassword) {
          localStorage.setItem('mustChangePassword', 'true');
        } else {
          localStorage.removeItem('mustChangePassword');
        }

        if (Array.isArray(action.payload.roles) && action.payload.roles.length > 0) {
          const chosen = pickDefaultRole(action.payload.roles) as Role | null;
          state.currentRole = chosen;
          if (chosen) {
            localStorage.setItem('currentRoleId', chosen.id);
            setRoleId(chosen.id);
          }
        }
      })
      .addCase(verifyTwoFactorLoginAsync.rejected, (state, action) => {
        state.isLoading = false;
        state.error = action.payload as string;
      })
      .addCase(changePasswordAsync.pending, (state) => {
        state.isLoading = true;
        state.error = null;
      })
      .addCase(changePasswordAsync.fulfilled, (state) => {
        state.isLoading = false;
        state.mustChangePassword = false;
        // Clear tokens and redirect to login
        clearAllAuthStorage();
        localStorage.removeItem('mustChangePassword'); // Clear the flag
        axiosServices.defaults.headers.common.Authorization = '';
        state.isLoggedIn = false;
        state.user = null;
        state.roles = [];
        state.currentRole = null;
      })
      .addCase(changePasswordAsync.rejected, (state, action) => {
        state.isLoading = false;
        state.error = action.payload as string;
      })
      .addCase(registerAsync.pending, (state) => {
        state.isLoading = true;
        state.error = null;
      })
      .addCase(registerAsync.fulfilled, (state, action) => {
        state.isLoading = false;

        if (action.payload.requiresVerification) {
          state.isLoggedIn = false;
          state.isInitialized = true;
          state.user = null;
          state.roles = [];
          state.currentRole = null;
        } else {
          state.isLoggedIn = true;
          state.isInitialized = true;
          state.user = action.payload.user;
          state.roles = action.payload.roles || [];

          if (action.payload.roles && action.payload.roles.length > 0) {
            const chosen = pickDefaultRole(action.payload.roles) as Role | null;
            state.currentRole = chosen;
            if (chosen) {
              localStorage.setItem('currentRoleId', chosen.id);
              setRoleId(chosen.id);
            }
          }
        }
      })
      .addCase(registerAsync.rejected, (state, action) => {
        state.isLoading = false;
        state.error = action.payload as string;
      })
      .addCase(logoutAsync.fulfilled, (state) => {
        state.isLoading = false;
        state.isLoggedIn = false;
        state.user = null;
        state.roles = [];
        state.currentRole = null;
        state.error = null;
        localStorage.removeItem('currentRoleId');
        clearRoleId?.();
      })
      .addCase(refreshTokenAsync.rejected, (state) => {
        state.isLoggedIn = false;
        state.user = null;
        state.roles = [];
        state.currentRole = null;
      })
      .addCase(switchRole.fulfilled, (state, action) => {
        if (action.payload) {
          state.currentRole = action.payload;
        }
      })
      // A background refresh (window focus), so no pending/rejected cases:
      // isLoading would swap pages such as Employees for a spinner and drop
      // their open dialogs, and auth.error is what the sign-in forms show.
      .addCase(refreshRoles.fulfilled, (state, action) => {
        state.roles = action.payload;

        // Update current role if it still exists in the refreshed roles
        if (state.currentRole) {
          const updatedCurrentRole = action.payload.find((r: Role) => r.id === state.currentRole?.id);
          if (updatedCurrentRole) {
            state.currentRole = updatedCurrentRole;
          } else if (action.payload.length > 0) {
            // If current role no longer exists, switch to first available role
            state.currentRole = action.payload[0];
            localStorage.setItem('currentRoleId', action.payload[0].id);
            setRoleId(action.payload[0].id);
          }
        }
      });
  }
});

export const { setCurrentRole, clearError, loginSuccess } = authSlice.actions;

export default authSlice.reducer;
