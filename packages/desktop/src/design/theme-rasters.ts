import kittyDesk from "../assets/agent-desk.jpg";
import deadletterDesk from "../assets/deadletter/deadletter-agent-desk.jpg";
import deadletterHero from "../assets/deadletter/deadletter-welcome-hero.webp";
import ultronDesk from "../assets/ultron/ultron-agent-desk.jpg";
import ultronHero from "../assets/ultron/ultron-welcome-hero.webp";
import type { BrandThemeId } from "./brand-themes.ts";

/**
 * Welcome art. Kitty keeps the original desk photo so that theme stays pixel-identical.
 * DeadLetterBot and Ultron use the rendered 720×720 heroes.
 */
export function welcomeImageFor(theme: BrandThemeId): { src: string; rendered: boolean } {
  if (theme === "deadletter" || theme === "glass") return { src: deadletterHero, rendered: true };
  if (theme === "ultron") return { src: ultronHero, rendered: true };
  return { src: kittyDesk, rendered: false };
}

/** Computer-desk raster. Kitty stays on the original agent-desk.jpg. */
export function agentDeskFor(theme: BrandThemeId): string {
  if (theme === "deadletter" || theme === "glass") return deadletterDesk;
  if (theme === "ultron") return ultronDesk;
  return kittyDesk;
}
