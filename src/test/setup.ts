import "@testing-library/jest-dom";

// Let component tests import the Supabase client without a local project.
if (!import.meta.env.VITE_SUPABASE_URL) import.meta.env.VITE_SUPABASE_URL = "https://placeholder.supabase.co";
if (!import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY) import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY = "public-placeholder-key";

Object.defineProperty(window, "matchMedia", {
  writable: true,
  value: (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => {},
  }),
});
