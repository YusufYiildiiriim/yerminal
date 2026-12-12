/** The Apps panel hosts native windows and only works on Windows; other platforms show it as passive. */
export const APPS_UNSUPPORTED_HINT = "Available on Windows only";

export function isWindowsPlatform(userAgent: string = typeof navigator === "undefined" ? "" : navigator.userAgent): boolean {
  return /Windows/i.test(userAgent);
}
