/**
 * Configurable HTTP client for react-schedule-kit.
 *
 * The calendar hooks call `api.get("/calendar/...")` etc. against YOUR backend.
 * Point it at your API once, at app startup:
 *
 *   import { configureCalendarApi } from "react-schedule-kit";
 *   configureCalendarApi({ baseURL: "https://api.myapp.com", apiKey: "..." });
 *
 * Or hand it your own pre-configured axios instance (recommended if you already
 * have auth interceptors):
 *
 *   configureCalendarApi({ axiosInstance: myAxios });
 *
 * The default base URL is "/api" (works when your frontend proxies to a backend
 * mounted at /api — the original convention).
 */
import axios, { type AxiosInstance } from "axios";

function build(baseURL: string, apiKey?: string): AxiosInstance {
  const inst = axios.create({ baseURL });
  if (apiKey) {
    inst.interceptors.request.use((config) => {
      config.headers = config.headers ?? {};
      (config.headers as Record<string, string>)["X-API-Key"] = apiKey;
      return config;
    });
  }
  return inst;
}

// Sensible default; override via configureCalendarApi().
let instance: AxiosInstance = build("/api");

export interface CalendarApiOptions {
  /** Base URL of your backend, e.g. "https://api.myapp.com" or "/api". */
  baseURL?: string;
  /** Optional API key sent as the X-API-Key header. */
  apiKey?: string;
  /** Bring your own axios instance (with your own auth/interceptors). */
  axiosInstance?: AxiosInstance;
}

export function configureCalendarApi(opts: CalendarApiOptions): void {
  if (opts.axiosInstance) {
    instance = opts.axiosInstance;
    return;
  }
  instance = build(opts.baseURL ?? "/api", opts.apiKey);
}

/** Thin proxy so hooks bind to whatever instance is current at call time. */
const api = {
  get: <T = unknown>(...a: Parameters<AxiosInstance["get"]>) => instance.get<T>(...a),
  post: <T = unknown>(...a: Parameters<AxiosInstance["post"]>) => instance.post<T>(...a),
  put: <T = unknown>(...a: Parameters<AxiosInstance["put"]>) => instance.put<T>(...a),
  patch: <T = unknown>(...a: Parameters<AxiosInstance["patch"]>) => instance.patch<T>(...a),
  delete: <T = unknown>(...a: Parameters<AxiosInstance["delete"]>) => instance.delete<T>(...a),
};

export default api;
