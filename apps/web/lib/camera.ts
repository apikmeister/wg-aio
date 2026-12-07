import type { Site } from "@/lib/site";

// the check-in scanner, the Job photo pages and the Detailer photo step
const CAMERA_PAGES = [/^\/check-in$/, /^\/jobs\/[^/]+$/, /^\/my-jobs\/[^/]+$/];

// a page keeps the camera policy it first loaded with, so links into these pages must be full page loads
export const usesCamera = (site: Site, path: string) => site === "admin" && CAMERA_PAGES.some((p) => p.test(path));
