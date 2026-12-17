import axios from 'axios';

const API_BASE_URL = '/api';

export const getMediaUrl = (path?: string | null) => {
  if (!path) return '';
  if (path.startsWith('http://') || path.startsWith('https://')) return path;
  let normalized = path.replace(/^(\/)?backend\//, '').replace(/^\/+/, '');
  if (!normalized.startsWith('uploads/')) {
    normalized = `uploads/${normalized}`;
  }
  return `/api/${normalized}`;
};

export const api = axios.create({
  baseURL: API_BASE_URL,
  withCredentials: true,
});

// --- In-Memory Stale-While-Revalidate Cache Adapter ---
interface CacheEntry {
  data: any;
  timestamp: number;
  ttl: number;
}

const memoryCache = new Map<string, CacheEntry>();

export const invalidateCache = (pattern?: string) => {
  if (!pattern) {
    memoryCache.clear();
    return;
  }
  for (const key of Array.from(memoryCache.keys())) {
    if (key.includes(pattern)) {
      memoryCache.delete(key);
    }
  }
};

const getCacheTtl = (url: string): number => {
  // Stammdaten: 5 Minuten Cache
  if (url.includes('/admin/settings') || url.includes('/teams') || url.includes('/holidays')) {
    return 300000;
  }
  // Listen & Übersichten: 30 Sekunden Cache (beschleunigt Tab- & Menüwechsel drastisch)
  if (url.includes('/organizer/events') || url.includes('/organizer/trainers') || url.includes('/matches') || url.includes('/training') || url.includes('/players')) {
    return 30000;
  }
  return 0;
};

const shouldCacheUrl = (url?: string): boolean => {
  if (!url) return false;
  // Bypassed URLs (Status-Polling, Ping, Stream-Chunks, Auth)
  if (
    url.includes('/status') ||
    url.includes('/progress') ||
    url.includes('/heatmap-status') ||
    url.includes('/track-ping') ||
    url.includes('/auth') ||
    url.includes('/health') ||
    url.includes('/verify-password')
  ) {
    return false;
  }
  return getCacheTtl(url) > 0;
};

// Add a request interceptor to include the token and match password in all requests
api.interceptors.request.use(
  (config) => {
    // In-Memory Caching für GET-Anfragen (0ms Latenz bei Seitenwechseln)
    const method = (config.method || 'get').toLowerCase();
    if (method === 'get' && shouldCacheUrl(config.url)) {
      const cacheKey = `${config.url}?${JSON.stringify(config.params || {})}`;
      const entry = memoryCache.get(cacheKey);
      const now = Date.now();

      if (entry && (now - entry.timestamp < entry.ttl)) {
        // Cache Hit! Sofort aus dem Speicher auflösen ohne Netzwerkverkehr
        config.adapter = () => Promise.resolve({
          data: JSON.parse(JSON.stringify(entry.data)),
          status: 200,
          statusText: 'OK (memory-cached)',
          headers: { 'x-cache': 'HIT' },
          config,
        });
      }
    }
    if (typeof window !== 'undefined') {
      const token = localStorage.getItem('matchtracker_token') || sessionStorage.getItem('matchtracker_token');
      if (token) {
        config.headers.Authorization = `Bearer ${token}`;
      }
      let matchId = new URLSearchParams(window.location.search).get('id');
      if (!matchId && config.url) {
        const matchUrlMatch = config.url.match(/\/(?:matches|analytics|videos)\/([a-zA-Z0-9_-]+)/);
        if (matchUrlMatch) {
          matchId = matchUrlMatch[1];
        }
      }
      if (matchId) {
        const storedPass = sessionStorage.getItem(`match_password_${matchId}`);
        if (storedPass) {
          config.headers['X-Match-Password'] = storedPass;
        }
      }
    }
    return config;
  },
  (error) => {
    return Promise.reject(error || new Error('Request Error'));
  }
);

// Add a response interceptor to handle caching & 401 Unauthorized errors
api.interceptors.response.use(
  (response) => {
    const method = (response.config.method || 'get').toLowerCase();
    const url = response.config.url || '';

    if (method === 'get' && shouldCacheUrl(url)) {
      if (response.headers?.['x-cache'] !== 'HIT' && response.status >= 200 && response.status < 300) {
        const cacheKey = `${url}?${JSON.stringify(response.config.params || {})}`;
        memoryCache.set(cacheKey, {
          data: response.data,
          timestamp: Date.now(),
          ttl: getCacheTtl(url)
        });
      }
    } else if (method !== 'get') {
      // Auto-Invalidierung bei allen schreibenden Aktionen (POST, PUT, DELETE, PATCH)
      if (url.includes('/matches')) invalidateCache('/matches');
      if (url.includes('/training') || url.includes('/exercises') || url.includes('/sessions')) {
        invalidateCache('/training');
      }
      if (url.includes('/organizer') || url.includes('/events') || url.includes('/holidays')) {
        invalidateCache('/organizer');
      }
      if (url.includes('/players')) invalidateCache('/players');
      if (url.includes('/teams')) invalidateCache('/teams');
      if (url.includes('/admin/settings')) invalidateCache('/admin/settings');
    }

    return response;
  },
  (error) => {
    // Check if the error is a 401 Unauthorized
    if (error.response && error.response.status === 401) {
      const originalRequestUrl = error.config?.url || '';

      // Define URLs or pages that should NOT trigger a redirect on 401
      if (typeof window !== 'undefined') {
        const currentPath = (window.location.pathname || '').replace(/\/$/, '') || '/';
        const isMatchesPage = currentPath.startsWith('/matches');
        const isLivePage = currentPath.startsWith('/live');

        const isMatchDetailOrAnalyticsRequest =
          originalRequestUrl &&
          (originalRequestUrl.match(/^\/matches\/[^/]+/) || originalRequestUrl.match(/^\/analytics\/[^/]+\/heatmap/) || originalRequestUrl.startsWith('/public/livestream'));

        if (isMatchesPage || isLivePage || isMatchDetailOrAnalyticsRequest) {
          return Promise.reject(error);
        }

        const isPublicPage =
          currentPath === '/login' ||
          currentPath === '/register' ||
          currentPath === '/reset-password' ||
          currentPath.startsWith('/install') ||
          currentPath.startsWith('/live');

        localStorage.removeItem('matchtracker_token');
        localStorage.removeItem('matchtracker_user');
        sessionStorage.removeItem('matchtracker_token');
        sessionStorage.removeItem('matchtracker_user');
        delete api.defaults.headers.common['Authorization'];

        // Only redirect if not already on a public page to prevent infinite loops
        if (!isPublicPage) {
          window.location.href = '/login';
        }
      }
    }
    return Promise.reject(error);
  }
);


// Helper to handle potential non-JSON responses
const safeJsonParse = (data: any) => {
  if (typeof data === 'string') {
    const trimmed = data.trim();
    if (!trimmed) return null;

    if (trimmed.startsWith('<!DOCTYPE') || trimmed.startsWith('<html')) {
      console.error("Server returned HTML instead of JSON. Check the network tab for CGI or Proxy errors.");
      return { error: "Server Error", details: "HTML response" };
    }

    try {
      // First try standard JSON.parse
      return JSON.parse(trimmed);
    } catch (e: any) {
      // If it fails with "Expected property name", it might be using single quotes
      // We don't want to use eval() or a complex regex, but we can log the error more clearly
      console.error("JSON Parse Error:", e.message);
      console.error("Invalid data sample:", trimmed.substring(0, 100));

      // Fallback: if it's not JSON, maybe it's just a string message from the server
      if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) {
        return trimmed;
      }

      return { error: "Invalid JSON response", details: trimmed, parseError: e.message };
    }
  }
  return data;
};

// Auth
export const registerUser = async (
  username: string, 
  email: string, 
  password: string, 
  firstName: string, 
  lastName: string, 
  teamId?: string, 
  role: string = 'TRAINER'
) => {
  const response = await api.post('/auth/register', { 
    username, 
    email, 
    password, 
    first_name: firstName, 
    last_name: lastName, 
    team_id: teamId || null, 
    role: role.toUpperCase() 
  });
  return safeJsonParse(response.data);
};

export const adminCreateUser = async (userData: {
  username: string;
  email: string;
  password: string;
  role: string;
  first_name: string;
  last_name: string;
  team_ids: string[];
}) => {
  const response = await api.post('/admin/users', userData);
  return safeJsonParse(response.data);
};

export const forgotPassword = async (email: string) => {
  const response = await api.post('/auth/forgot-password', { email });
  return safeJsonParse(response.data);
};

export const resetPassword = async (token: string, newPassword: string) => {
  const response = await api.post('/auth/reset-password', { token, new_password: newPassword });
  return safeJsonParse(response.data);
};

export const loginUser = async (username: string, password: string, rememberMe: boolean = false) => {

  const params = new URLSearchParams();
  params.append('username', username);
  params.append('password', password);
  params.append('remember_me', String(rememberMe));

  const response = await api.post('/auth/login', params, {
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded'
    }
  });
  return safeJsonParse(response.data);
};

// Admin
export const getAllUsers = async () => {
  const response = await api.get('/admin/users');
  return safeJsonParse(response.data);
};

export const getOnlineStats = async () => {
  const response = await api.get('/admin/online-stats');
  return safeJsonParse(response.data);
};

export const updateUserRole = async (userId: string, role: string) => {
  const response = await api.put(`/admin/users/${userId}/role`, { role });
  return safeJsonParse(response.data);
};

export const deleteUser = async (userId: string) => {
  const response = await api.delete(`/admin/users/${userId}`);
  return safeJsonParse(response.data);
};

// System Settings
export const getSystemSettings = async () => {
  const response = await api.get('/admin/settings');
  return safeJsonParse(response.data);
};

export const updateSystemSettings = async (settings: any) => {
  const response = await api.put('/admin/settings', settings);
  return safeJsonParse(response.data);
};

export const testSmtpEmail = async (smtpConfig?: any) => {
  const response = await api.post('/admin/test-email', smtpConfig || {});
  return safeJsonParse(response.data);
};

export const geocodeWeatherAddress = async (payload: { address?: string; city?: string; postal_code?: string; query?: string }) => {
  const response = await api.post('/admin/weather/geocode', payload);
  return safeJsonParse(response.data);
};

export const testWeatherWarning = async (targetEmail?: string) => {
  const response = await api.post('/admin/weather/test-warning', { target_email: targetEmail });
  return safeJsonParse(response.data);
};

export const testWeeklyWeatherReport = async (targetEmail?: string) => {
  const response = await api.post('/admin/weather/test-weekly-report', { target_email: targetEmail });
  return safeJsonParse(response.data);
};

export const getWeatherForecast = async () => {
  const response = await api.get('/admin/weather/forecast');
  return safeJsonParse(response.data);
};

export const approveUser = async (userId: string, isApproved: boolean) => {
  const response = await api.put(`/admin/users/${userId}/approve`, { is_approved: isApproved });
  return safeJsonParse(response.data);
};

export const deleteMatch = async (matchId: string) => {
  const response = await api.delete(`/admin/matches/${matchId}`);
  return safeJsonParse(response.data);
};

export const uploadFullMatch = async (formData: FormData, onUploadProgress: (progressEvent: any) => void) => {
  const response = await api.post('/admin/matches', formData, {
    headers: {
      'Content-Type': 'multipart/form-data',
    },
    onUploadProgress,
  });
  return safeJsonParse(response.data);
};

export const replaceMatchVideo = async (matchId: string, formData: FormData, onUploadProgress?: (progressEvent: any) => void) => {
  const response = await api.post(`/admin/matches/${matchId}/replace-video`, formData, {
    headers: {
      'Content-Type': 'multipart/form-data',
    },
    onUploadProgress,
  });
  return safeJsonParse(response.data);
};

export const deleteMatchStream = async (matchId: string, streamId: string) => {
  const response = await api.delete(`/admin/matches/${matchId}/streams/${streamId}`);
  return safeJsonParse(response.data);
};

export const convertMatchStreamType = async (matchId: string, streamId: string, newType: '16x9' | '32x9') => {
  const response = await api.post(`/admin/matches/${matchId}/streams/${streamId}/convert-type`, {
    new_type: newType
  });
  return safeJsonParse(response.data);
};

export const repairMatchStream = async (matchId: string, streamType?: '16x9' | '32x9' | string) => {
  const query = streamType ? `?stream_type=${encodeURIComponent(streamType)}` : '';
  const response = await api.post(`/videos/matches/${matchId}/repair-stream${query}`);
  return safeJsonParse(response.data);
};



// Matches
export const getMatches = async (params?: { category?: string; team_id?: string }) => {
  try {
    const query = new URLSearchParams();
    if (params?.category && params.category !== 'ALL') query.append('category', params.category);
    if (params?.team_id && params.team_id !== 'ALL') query.append('team_id', params.team_id);
    const url = `/matches${query.toString() ? `?${query.toString()}` : ''}`;
    const response = await api.get(url);
    return safeJsonParse(response.data);
  } catch (error: any) {
    console.error("API Error in getMatches:", error);
    if (error.response && error.response.data) {
        return { 
            error: "Backend Fehler", 
            details: typeof error.response.data === 'string' ? error.response.data : (error.response.data.detail || JSON.stringify(error.response.data)) 
        };
    }
    return { error: "Verbindung zum Server fehlgeschlagen", details: error.message };
  }
};

export const getMatchDetails = async (id: string) => {
  const response = await api.get(`/matches/${id}`);
  return safeJsonParse(response.data);
};

export const updateMatchDetails = async (id: string, details: any) => {
  const response = await api.put(`/matches/${id}`, details);
  return safeJsonParse(response.data);
};

export const updateMatchPasswordProtection = async (id: string, isProtected: boolean, password?: string, expiresAt?: string | null) => {
  const response = await api.put(`/matches/${id}/password-protection`, {
    is_protected: isProtected,
    password: password,
    expires_at: expiresAt || null
  });
  return safeJsonParse(response.data);
};

export const verifyMatchPassword = async (id: string, password: string) => {
  const response = await api.post(`/matches/${id}/verify-password`, { password });
  const data = safeJsonParse(response.data);

  if (data && (data.status === 'success' || data.token)) {
    if (typeof window !== 'undefined') {
      sessionStorage.setItem(`match_password_${id}`, password);
    }
    if (data.token) {
      localStorage.setItem('matchtracker_token', data.token);
      api.defaults.headers.common['Authorization'] = `Bearer ${data.token}`;
    }
  }
  return data;
};

export const getMatchAnalytics = async (id: string) => {
  const response = await api.get(`/analytics/${id}/heatmap`);
  return safeJsonParse(response.data);
};

export const addMatchEvent = async (matchId: string, eventType: string, videoTimeMs: number, details: any = {}) => {
  const response = await api.post(`/matches/${matchId}/events`, {
    event_type: eventType,
    video_time_ms: videoTimeMs,
    details: details
  });
  return safeJsonParse(response.data);
};

export const updateMatchEvent = async (matchId: string, eventId: string, details: any, videoTimeMs?: number) => {
  const payload: any = { details };
  if (videoTimeMs !== undefined) {
    payload.video_time_ms = videoTimeMs;
  }
  const response = await api.put(`/matches/${matchId}/events/${eventId}`, payload);
  return safeJsonParse(response.data);
};

export const deleteMatchEvent = async (match_id: string, event_id: string) => {
  const response = await api.delete(`/matches/${match_id}/events/${event_id}`);
  return safeJsonParse(response.data);
};

// Subscriptions
export const subscribeToMatch = async (match_id: string) => {
  const response = await api.post(`/matches/${match_id}/subscribe`);
  return safeJsonParse(response.data);
};

export const unsubscribeFromMatch = async (match_id: string) => {
  const response = await api.post(`/matches/${match_id}/unsubscribe`);
  return safeJsonParse(response.data);
};

export const generateHeatmap = async (matchId: string) => {
    const response = await api.post(`/matches/${matchId}/generate-heatmap`);
    return safeJsonParse(response.data);
};

export const getHeatmapStatus = async (matchId: string) => {
    const response = await api.get(`/matches/${matchId}/heatmap-status`);
    return safeJsonParse(response.data);
};

export const deleteHeatmap = async (matchId: string) => {
    const response = await api.delete(`/matches/${matchId}/heatmap`);
    return safeJsonParse(response.data);
};

export const cancelHeatmap = async (matchId: string) => {
    const response = await api.post(`/matches/${matchId}/heatmap/cancel`);
    return safeJsonParse(response.data);
};

export const getFieldCalibration = async (matchId: string) => {
    const response = await api.get(`/matches/${matchId}/calibration`);
    return safeJsonParse(response.data);
};

export const saveFieldCalibration = async (matchId: string, calibration: { src_points: { x: number; y: number }[]; pitch_type?: string; homography_matrix?: number[] }) => {
    const response = await api.post(`/matches/${matchId}/calibration`, calibration);
    return safeJsonParse(response.data);
};


// Video Correction
export const getMatchPreview = async (matchId: string) => {
    const response = await api.get(`/videos/${matchId}/preview`);
    return safeJsonParse(response.data);
};

export const correctFisheye = async (matchId: string, params: any) => {
    const response = await api.post(`/videos/${matchId}/correct-fisheye`, params);
    return safeJsonParse(response.data);
};

export const updateVideoAdjustments = async (matchId: string, adjustments: { brightness: number, contrast: number, saturation: number, hue: number }) => {
    const response = await api.post(`/videos/${matchId}/adjustments`, adjustments);
    return safeJsonParse(response.data);
};

// Teams API
export const getTeams = async () => {
  const response = await api.get('/teams');
  return safeJsonParse(response.data);
};

export const getMyTeams = async () => {
  const response = await api.get('/teams/my');
  return safeJsonParse(response.data);
};

export const createTeam = async (name: string, age_group?: string) => {
  const response = await api.post('/teams', { name, age_group });
  return safeJsonParse(response.data);
};

export const updateTeam = async (teamId: string, data: { name?: string, age_group?: string }) => {
  const response = await api.put(`/teams/${teamId}`, data);
  return safeJsonParse(response.data);
};

export const deleteTeam = async (teamId: string) => {
  const response = await api.delete(`/teams/${teamId}`);
  return safeJsonParse(response.data);
};

export const getUnassignedMatches = async () => {
  const response = await api.get('/matches/unassigned/list');
  return safeJsonParse(response.data);
};

export const batchAssignMatches = async (matchIds: string[], teamId: string, category?: string) => {
  const response = await api.post('/matches/batch-assign', {
    match_ids: matchIds,
    team_id: teamId,
    category: category || null
  });
  return safeJsonParse(response.data);
};

// User Profile API
export const getMyProfile = async () => {
  const response = await api.get('/users/me');
  return safeJsonParse(response.data);
};

export const updateMyProfile = async (data: { 
  username?: string; 
  email?: string;
  first_name?: string;
  last_name?: string;
  ai_provider?: string;
  ai_api_key?: string;
  ai_model_name?: string;
}) => {
  const response = await api.put('/users/me', data);
  return safeJsonParse(response.data);
};

export const updateMyPassword = async (data: { current_password: string; new_password: string }) => {
  const response = await api.put('/users/me/password', data);
  return safeJsonParse(response.data);
};

export const deleteMyAccount = async (password: string) => {
  const response = await api.delete('/users/me', { data: { password } });
  return safeJsonParse(response.data);
};

export const updateMyPreferences = async (data: { notify_on_new_video?: boolean; notify_on_analysis?: boolean }) => {
  const response = await api.put('/users/me/preferences', data);
  return safeJsonParse(response.data);
};

export const uploadMyAvatar = async (formData: FormData) => {
  const response = await api.post('/users/me/avatar', formData, {
    headers: { 'Content-Type': 'multipart/form-data' }
  });
  return safeJsonParse(response.data);
};


export const updateUserTeams = async (userId: string, teamsData: Array<string | { team_id: string; can_edit: boolean }>) => {
  let payload: any = {};
  if (teamsData.length > 0 && typeof teamsData[0] === 'object') {
    payload = { teams: teamsData };
  } else {
    payload = { team_ids: teamsData };
  }
  const response = await api.put(`/admin/users/${userId}/teams`, payload);
  return safeJsonParse(response.data);
};

export const sendTeamRequest = async (teamId: string, message?: string) => {
  const response = await api.post('/users/me/team-request', { team_id: teamId, message });
  return safeJsonParse(response.data);
};

// Training API
export const getExercises = async (params?: { age_group?: string; focus_area?: string; min_players?: number; search?: string; limit?: number }) => {
  const query = new URLSearchParams();
  if (params?.age_group) query.append('age_group', params.age_group);
  if (params?.focus_area) query.append('focus_area', params.focus_area);
  if (params?.min_players) query.append('min_players', params.min_players.toString());
  if (params?.search) query.append('search', params.search);
  if (params?.limit) query.append('limit', params.limit.toString());
  const response = await api.get(`/training/exercises${query.toString() ? `?${query.toString()}` : ''}`);
  return safeJsonParse(response.data);
};

export const createExercise = async (data: any) => {
  const response = await api.post('/training/exercises', data);
  return safeJsonParse(response.data);
};

export const getExercise = async (id: number) => {
  const response = await api.get(`/training/exercises/${id}`);
  return safeJsonParse(response.data);
};

export const updateExercise = async (id: number, data: any) => {
  const response = await api.put(`/training/exercises/${id}`, data);
  return safeJsonParse(response.data);
};

export const deleteExercise = async (id: number) => {
  const response = await api.delete(`/training/exercises/${id}`);
  return safeJsonParse(response.data);
};

export const duplicateExercise = async (id: number, title?: string) => {
  const response = await api.post(`/training/exercises/${id}/duplicate`, title ? { title } : {});
  return safeJsonParse(response.data);
};

export const getTrainingSessions = async (team_id?: string) => {
  const url = team_id ? `/training/sessions?team_id=${team_id}` : '/training/sessions';
  const response = await api.get(url);
  return safeJsonParse(response.data);
};

export const createTrainingSession = async (data: any) => {
  const response = await api.post('/training/sessions', data);
  return safeJsonParse(response.data);
};

export const getTrainingSession = async (id: number) => {
  const response = await api.get(`/training/sessions/${id}`);
  return safeJsonParse(response.data);
};

export const updateTrainingSession = async (id: number, data: any) => {
  const response = await api.put(`/training/sessions/${id}`, data);
  return safeJsonParse(response.data);
};

export const deleteTrainingSession = async (id: number) => {
  const response = await api.delete(`/training/sessions/${id}`);
  return safeJsonParse(response.data);
};

export const toggleShareTrainingSession = async (id: number) => {
  const response = await api.post(`/training/sessions/${id}/toggle-share`);
  return safeJsonParse(response.data);
};

// Organizer API
export const getCalendarEvents = async (params?: { team_id?: string; event_type?: string }) => {
  const query = new URLSearchParams();
  if (params?.team_id) query.append('team_id', params.team_id);
  if (params?.event_type) query.append('event_type', params.event_type);
  const response = await api.get(`/organizer/events${query.toString() ? `?${query.toString()}` : ''}`);
  return safeJsonParse(response.data);
};

export const getOrganizerTrainers = async () => {
  const response = await api.get('/organizer/trainers');
  return safeJsonParse(response.data);
};

export const createCalendarEvent = async (data: any) => {
  const response = await api.post('/organizer/events', data);
  return safeJsonParse(response.data);
};

export const updateCalendarEvent = async (id: number, data: any) => {
  const response = await api.put(`/organizer/events/${id}`, data);
  return safeJsonParse(response.data);
};

export const linkCalendarEventTrainingSession = async (eventId: number, trainingSessionId: number | null) => {
  const response = await api.put(`/organizer/events/${eventId}/training-session`, {
    training_session_id: trainingSessionId
  });
  return safeJsonParse(response.data);
};

export const deleteCalendarEvent = async (id: number, deleteFollowing: boolean = false) => {
  const response = await api.delete(`/organizer/events/${id}?delete_following=${deleteFollowing}`);
  return safeJsonParse(response.data);
};

export const getEventAttendance = async (eventId: number) => {
  const response = await api.get(`/organizer/events/${eventId}/attendance`);
  return safeJsonParse(response.data);
};

export const saveEventAttendance = async (
  eventId: number,
  attendances: Array<{
    player_id: string;
    status: string;
    absence_reason?: string | null;
    notes?: string | null;
  }>
) => {
  const response = await api.post(`/organizer/events/${eventId}/attendance`, { attendances });
  return safeJsonParse(response.data);
};

export const importFussballDeMatches = async (urlOrTeamId: string, teamId: string) => {
  const response = await api.post('/organizer/import/fussball-de', {
    url_or_team_id: urlOrTeamId,
    team_id: teamId
  });
  return safeJsonParse(response.data);
};

export const subscribePushNotifications = async (subscription: { endpoint: string; p256dh: string; auth: string }) => {
  const response = await api.post('/organizer/push/subscribe', subscription);
  return safeJsonParse(response.data);
};

export const unsubscribePushNotifications = async (endpoint: string) => {
  const response = await api.post('/organizer/push/unsubscribe', { endpoint });
  return safeJsonParse(response.data);
};

export const sendTestPushNotification = async () => {
  const response = await api.post('/organizer/push/test');
  return safeJsonParse(response.data);
};

export const cleanupOrganizerMatches = async (teamId?: string | null, onlyFussballDe: boolean = false) => {
  const response = await api.post('/organizer/events-cleanup/matches', {
    team_id: teamId || null,
    only_fussball_de: onlyFussballDe
  });
  return safeJsonParse(response.data);
};

// --- School Holidays API (Schulferien) ---

export interface SchoolHoliday {
  id: number;
  name: string;
  start_date: string;
  end_date: string;
  state_or_region?: string | null;
  source?: string;
  created_by_user_id?: string | null;
  created_at?: string;
}

export const getSchoolHolidays = async (params?: { year?: number; start_date?: string; end_date?: string }) => {
  const query = new URLSearchParams();
  if (params?.year) query.append('year', params.year.toString());
  if (params?.start_date) query.append('start_date', params.start_date);
  if (params?.end_date) query.append('end_date', params.end_date);
  const response = await api.get(`/organizer/holidays${query.toString() ? `?${query.toString()}` : ''}`);
  return safeJsonParse(response.data);
};

export const importSchoolHolidaysIcs = async (file: File) => {
  const formData = new FormData();
  formData.append('file', file);
  const response = await api.post('/organizer/holidays/import-ics', formData, {
    headers: {
      'Content-Type': 'multipart/form-data'
    }
  });
  return safeJsonParse(response.data);
};

export const importSchoolHolidaysIcsText = async (icsText: string) => {
  const response = await api.post('/organizer/holidays/import-ics-text', { ics_text: icsText });
  return safeJsonParse(response.data);
};

export const createSchoolHoliday = async (data: {
  name: string;
  start_date: string;
  end_date: string;
  state_or_region?: string;
}) => {
  const response = await api.post('/organizer/holidays', data);
  return safeJsonParse(response.data);
};

export const deleteSchoolHoliday = async (id: number) => {
  const response = await api.delete(`/organizer/holidays/${id}`);
  return safeJsonParse(response.data);
};

export const deleteAllSchoolHolidays = async (year?: number) => {
  const query = new URLSearchParams();
  if (year) query.append('year', year.toString());
  const response = await api.delete(`/organizer/holidays${query.toString() ? `?${query.toString()}` : ''}`);
  return safeJsonParse(response.data);
};

// --- Player Management API ---

export interface AttendanceTypeStat {
  attended: number;
  total: number;
  percentage: number;
  since_date?: string | null;
  reference_event_id?: number | null;
}

export interface AttendanceResetPayload {
  team_id?: string | null;
  event_type: string; // 'TRAINING' | 'INDOOR_TRAINING' | 'MATCH' | 'TOURNAMENT' | 'ALL'
  before_date?: string | null;
  since_date?: string | null;
}

export interface AttendanceResetPreviewResponse {
  count: number;
  player_count: number;
  team_id?: string | null;
  team_name?: string | null;
  event_type: string;
}

export interface AttendanceResetResponse {
  success: boolean;
  deleted_count: number;
  message: string;
}

export const getPlayers = async (params?: {
  team_id?: string;
  search?: string;
  limit?: number;
  since_event_id?: number | null;
  since_date?: string | null;
}) => {
  const query = new URLSearchParams();
  if (params?.team_id) query.append('team_id', params.team_id);
  if (params?.search) query.append('search', params.search);
  if (params?.limit) query.append('limit', params.limit.toString());
  if (params?.since_event_id) query.append('since_event_id', params.since_event_id.toString());
  if (params?.since_date) query.append('since_date', params.since_date);
  const response = await api.get(`/players${query.toString() ? `?${query.toString()}` : ''}`);
  return safeJsonParse(response.data);
};

export const getAttendanceResetPreview = async (params: {
  team_id?: string | null;
  event_type?: string;
  before_date?: string | null;
  since_date?: string | null;
}): Promise<AttendanceResetPreviewResponse> => {
  const query = new URLSearchParams();
  if (params.team_id && params.team_id !== 'ALL') query.append('team_id', params.team_id);
  if (params.event_type) query.append('event_type', params.event_type);
  if (params.before_date) query.append('before_date', params.before_date);
  if (params.since_date) query.append('since_date', params.since_date);
  const response = await api.get(`/players/attendance/reset/preview${query.toString() ? `?${query.toString()}` : ''}`);
  return safeJsonParse(response.data);
};

export const resetPlayerAttendance = async (
  payload: AttendanceResetPayload
): Promise<AttendanceResetResponse> => {
  const response = await api.post('/players/attendance/reset', payload);
  return safeJsonParse(response.data);
};

export const getPlayer = async (id: string) => {
  const response = await api.get(`/players/${id}`);
  return safeJsonParse(response.data);
};

export const createPlayer = async (data: any) => {
  const response = await api.post('/players', data);
  return safeJsonParse(response.data);
};

export const updatePlayer = async (id: string, data: any) => {
  const response = await api.put(`/players/${id}`, data);
  return safeJsonParse(response.data);
};

export const transferPlayerTeam = async (id: string, team_id: string) => {
  const response = await api.put(`/players/${id}/transfer`, { team_id });
  return safeJsonParse(response.data);
};

export const deletePlayer = async (id: string) => {
  const response = await api.delete(`/players/${id}`);
  return safeJsonParse(response.data);
};

export const importDfbCsv = async (team_id: string, file: File) => {
  const formData = new FormData();
  formData.append('team_id', team_id);
  formData.append('file', file);
  const response = await api.post('/players/import-dfb-csv', formData, {
    headers: { 'Content-Type': 'multipart/form-data' }
  });
  return safeJsonParse(response.data);
};

export const getPlayerAttendance = async (player_id: string) => {
  const response = await api.get(`/players/${player_id}/attendance`);
  return safeJsonParse(response.data);
};

export const recordAttendance = async (data: any) => {
  const response = await api.post('/players/attendance', data);
  return safeJsonParse(response.data);
};

export const toggleTodayAttendance = async (player_id: string, event_type: string = 'TRAINING') => {
  const response = await api.post(`/players/${player_id}/toggle-today-attendance?event_type=${event_type}`);
  return safeJsonParse(response.data);
};

export const getPlayerEvaluations = async (player_id: string) => {
  const response = await api.get(`/players/${player_id}/evaluations`);
  return safeJsonParse(response.data);
};

export const createPlayerEvaluation = async (player_id: string, data: any) => {
  const response = await api.post(`/players/${player_id}/evaluations`, data);
  return safeJsonParse(response.data);
};

export const updatePlayerEvaluation = async (eval_id: number, data: any) => {
  const response = await api.put(`/players/evaluations/${eval_id}`, data);
  return safeJsonParse(response.data);
};

export const syncBirthdaysToOrganizer = async () => {
  const response = await api.post('/players/sync-birthdays-to-organizer');
  return safeJsonParse(response.data);
};

export const approvePlayerEvaluation = async (eval_id: number) => {
  const response = await api.post(`/players/evaluations/${eval_id}/approve`);
  return safeJsonParse(response.data);
};

export const deletePlayerEvaluation = async (eval_id: number) => {
  const response = await api.delete(`/players/evaluations/${eval_id}`);
  return safeJsonParse(response.data);
};

export const getPlayerTaggedEvents = async (playerId: string) => {
  const response = await api.get(`/players/${playerId}/tagged_events`);
  return safeJsonParse(response.data);
};

export const updateUserModulePermissions = async (userId: string, modulePermissions: Record<string, boolean>) => {
  const response = await api.put(`/admin/users/${userId}/permissions`, { module_permissions: modulePermissions });
  return safeJsonParse(response.data);
};

export const triggerFtpBackup = async () => {
  const response = await api.post('/admin/backup/trigger-ftp');
  return safeJsonParse(response.data);
};

export const testFtpConnection = async (data: { host: string; port?: number; user: string; password?: string; path?: string }) => {
  const response = await api.post('/admin/backup/test-ftp', data);
  return safeJsonParse(response.data);
};

export const processVoiceOrText = async (formData: FormData) => {
  const response = await api.post('/ai/voice-process', formData, {
    headers: { 'Content-Type': 'multipart/form-data' }
  });
  return safeJsonParse(response.data);
};

export const checkSystemUpdates = async () => {
  const response = await api.get('/admin/updates/check');
  return safeJsonParse(response.data);
};

export const applySystemUpdates = async () => {
  const response = await api.post('/admin/updates/apply');
  return safeJsonParse(response.data);
};

export const getSystemUpdateStatus = async () => {
  const response = await api.get('/admin/updates/status');
  return safeJsonParse(response.data);
};

export const getSystemChangelog = async () => {
  const response = await api.get('/admin/system/changelog');
  return safeJsonParse(response.data);
};

export const scanExerciseCard = async (formData: FormData) => {
  const response = await api.post('/ai/scan-exercise', formData, {
    headers: { 'Content-Type': 'multipart/form-data' }
  });
  return safeJsonParse(response.data);
};

// --- Tactics Board API ---

export const getTacticsPreferences = async () => {
  const response = await api.get('/tactics/preferences');
  return safeJsonParse(response.data);
};

export const saveTacticsPreferences = async (data: any) => {
  const response = await api.put('/tactics/preferences', data);
  return safeJsonParse(response.data);
};

export const getTacticsBoards = async (params?: { category?: string; team_id?: string }) => {
  const query = new URLSearchParams();
  if (params?.category) query.append('category', params.category);
  if (params?.team_id) query.append('team_id', params.team_id);
  const response = await api.get(`/tactics/boards${query.toString() ? `?${query.toString()}` : ''}`);
  return safeJsonParse(response.data);
};

export const getTacticsBoard = async (id: string) => {
  const response = await api.get(`/tactics/boards/${id}`);
  return safeJsonParse(response.data);
};

export const createTacticsBoard = async (data: any) => {
  const response = await api.post('/tactics/boards', data);
  return safeJsonParse(response.data);
};

export const updateTacticsBoard = async (id: string, data: any) => {
  const response = await api.put(`/tactics/boards/${id}`, data);
  return safeJsonParse(response.data);
};

export const deleteTacticsBoard = async (id: string) => {
  const response = await api.delete(`/tactics/boards/${id}`);
  return safeJsonParse(response.data);
};

export const duplicateTacticsBoard = async (id: string) => {
  const response = await api.post(`/tactics/boards/${id}/duplicate`);
  return safeJsonParse(response.data);
};

export const getTacticsFormations = async () => {
  const response = await api.get('/tactics/formations');
  return safeJsonParse(response.data);
};

export const createTacticsFormation = async (data: any) => {
  const response = await api.post('/tactics/formations', data);
  return safeJsonParse(response.data);
};

export const deleteTacticsFormation = async (id: string) => {
  const response = await api.delete(`/tactics/formations/${id}`);
  return safeJsonParse(response.data);
};


export const detectMatchHighlights = async (matchId: string, speed: 'fast' | 'normal' | 'slow' = 'normal') => {
  const response = await api.post(`/videos/matches/${matchId}/detect-highlights`, null, { params: { speed } });
  return safeJsonParse(response.data);
};

export const getMatchHighlightStatus = async (matchId: string) => {
  const response = await api.get(`/videos/matches/${matchId}/highlight-status`);
  return safeJsonParse(response.data);
};

export const getUserStatisticsOverview = async () => {
  const response = await api.get('/admin/users/stats/overview');
  return safeJsonParse(response.data);
};

export const getSingleUserStatistics = async (userId: string) => {
  const response = await api.get(`/admin/users/${userId}/stats`);
  return safeJsonParse(response.data);
};

export const getUserActivityLogs = async (userId: string, page: number = 1, limit: number = 25, activityType?: string) => {
  const response = await api.get(`/admin/users/${userId}/activity-logs`, {
    params: { page, limit, activity_type: activityType }
  });
  return safeJsonParse(response.data);
};

export const trackUserPing = async (matchId?: string, durationSeconds: number = 30, module: string = 'match_video') => {
  try {
    const response = await api.post('/analytics/track-ping', {
      match_id: matchId,
      duration_seconds: durationSeconds,
      module
    });
    return safeJsonParse(response.data);
  } catch (err) {
    return null;
  }
};

// Legal / DSGVO / Impressum Pages
export const getPublicLegalPages = async () => {
  const response = await api.get('/public/legal-pages');
  return safeJsonParse(response.data);
};

export const getLegalTemplates = async () => {
  const response = await api.get('/public/legal-templates');
  return safeJsonParse(response.data);
};

// ==========================================
// SYSTEM LOGS (BACKEND & FRONTEND)
// ==========================================

export interface SystemLogItem {
  id: string;
  source: 'backend' | 'frontend';
  level: 'DEBUG' | 'INFO' | 'WARNING' | 'ERROR' | 'CRITICAL';
  message: string;
  module?: string;
  details?: any;
  is_irrelevant: boolean;
  created_at: string;
}

export interface SystemLogsResponse {
  total: number;
  offset: number;
  limit: number;
  stats: {
    total_all: number;
    backend_count: number;
    frontend_count: number;
    error_count: number;
    warning_count: number;
    irrelevant_count: number;
  };
  logs: SystemLogItem[];
}

export const getSystemLogs = async (params: {
  source?: string;
  level?: string;
  search?: string;
  show_irrelevant?: 'false' | 'true' | 'only';
  limit?: number;
  offset?: number;
}): Promise<SystemLogsResponse> => {
  const response = await api.get('/admin/logs', { params });
  return safeJsonParse(response.data);
};

export const sendClientLog = async (data: {
  level?: string;
  message: string;
  module?: string;
  details?: any;
}) => {
  try {
    const response = await api.post('/admin/logs/client', data);
    return safeJsonParse(response.data);
  } catch (err) {
    return null;
  }
};

export const setLogIrrelevant = async (logId: string, isIrrelevant: boolean) => {
  const response = await api.patch(`/admin/logs/${logId}/irrelevant`, { is_irrelevant: isIrrelevant });
  return safeJsonParse(response.data);
};

export const markLogPatternIrrelevant = async (pattern: string, markExisting: boolean = true) => {
  const response = await api.post('/admin/logs/mark-pattern-irrelevant', { pattern, mark_existing: markExisting });
  return safeJsonParse(response.data);
};

export const getLogIrrelevantPatterns = async () => {
  const response = await api.get('/admin/logs/irrelevant-patterns');
  return safeJsonParse(response.data);
};

export const deleteLogIrrelevantPattern = async (pattern: string) => {
  const response = await api.delete('/admin/logs/irrelevant-pattern', { data: { pattern } });
  return safeJsonParse(response.data);
};

export const clearSystemLogs = async (olderThanDays?: number, onlyIrrelevant: boolean = false) => {
  const response = await api.delete('/admin/logs', {
    params: { older_than_days: olderThanDays, only_irrelevant: onlyIrrelevant }
  });
  return safeJsonParse(response.data);
};

export const createTestLogs = async () => {
  const response = await api.post('/admin/logs/test');
  return safeJsonParse(response.data);
};

export const cancelMatchHlsConversion = async (matchId: string) => {
  const response = await api.post(`/videos/matches/${matchId}/cancel-hls`);
  invalidateCache('/matches');
  return safeJsonParse(response.data);
};

export const cancelAllHlsConversions = async () => {
  const response = await api.post('/videos/cancel-all-hls');
  invalidateCache('/matches');
  return safeJsonParse(response.data);
};

// ==========================================
// ADMIN API-KEYS (MATCHTRACK-STITCHER)
// ==========================================

export interface ApiKeyItem {
  id: string;
  name: string;
  key_prefix: string;
  user_id: string;
  username: string;
  user_role: string;
  is_active: boolean;
  is_expired: boolean;
  expires_at?: string | null;
  last_used_at?: string | null;
  created_at?: string | null;
}

export const getAdminApiKeys = async (): Promise<{ keys: ApiKeyItem[] }> => {
  const response = await api.get('/admin/api-keys');
  return safeJsonParse(response.data);
};

export const createAdminApiKey = async (data: {
  name: string;
  user_id?: string;
  expires_in_days?: number | null;
}): Promise<{ api_key: string; item: ApiKeyItem }> => {
  const response = await api.post('/admin/api-keys', data);
  return safeJsonParse(response.data);
};

export const toggleAdminApiKey = async (keyId: string): Promise<{ success: boolean; item: ApiKeyItem }> => {
  const response = await api.patch(`/admin/api-keys/${keyId}/toggle`);
  return safeJsonParse(response.data);
};

export const deleteAdminApiKey = async (keyId: string): Promise<{ success: boolean; message: string }> => {
  const response = await api.delete(`/admin/api-keys/${keyId}`);
  return safeJsonParse(response.data);
};




