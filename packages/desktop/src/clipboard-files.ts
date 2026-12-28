/** Collect unique files from a paste or drop DataTransfer. */
export function filesFromDataTransfer(data: DataTransfer | null | undefined): File[] {
  if (!data) return [];
  const files: File[] = [];
  const push = (file: File | null) => {
    if (!file) return;
    if (
      files.some(
        (existing) =>
          existing.name === file.name &&
          existing.size === file.size &&
          existing.type === file.type &&
          existing.lastModified === file.lastModified,
      )
    ) {
      return;
    }
    files.push(file);
  };
  if (data.files) {
    for (const file of Array.from(data.files)) push(file);
  }
  if (data.items) {
    for (const item of Array.from(data.items)) {
      if (item.kind === "file") push(item.getAsFile());
    }
  }
  return files;
}

export function dataTransferHasFiles(data: DataTransfer | null | undefined): boolean {
  if (!data) return false;
  if (data.files && data.files.length > 0) return true;
  return Array.from(data.types ?? []).includes("Files");
}
