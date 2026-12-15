// The browser workspace supplies a constant fixture variant of this module.
export const useSample = import.meta.env.DEV || import.meta.env.MODE === "fixture";
export const releaseId: string = import.meta.env.VITE_BOARD_RELEASE || "Local build";
