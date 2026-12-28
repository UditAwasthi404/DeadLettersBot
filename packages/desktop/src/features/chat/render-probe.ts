/** Test-only render counters. Production UI never reads these. */
export const chatTimelineRenders = { count: 0 };
export const sidebarRenders = { count: 0 };
export const liveStageRenders = { count: 0 };
export const fileLibraryRenders = { count: 0 };

export function resetRenderProbes(): void {
  chatTimelineRenders.count = 0;
  sidebarRenders.count = 0;
  liveStageRenders.count = 0;
  fileLibraryRenders.count = 0;
}
