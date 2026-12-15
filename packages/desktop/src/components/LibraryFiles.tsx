import { FileText } from "../design/icons/index.ts";
import { filterFilesByName } from "../artifact-files.ts";
import { type ChatFileArtifact, formatFileSize } from "../file-artifact.ts";

export function LibraryFiles({
  files,
  query,
  onQuery,
  onOpen,
}: {
  files: readonly ChatFileArtifact[];
  query: string;
  onQuery: (value: string) => void;
  onOpen: (file: ChatFileArtifact) => void;
}) {
  const visible = filterFilesByName(files, query);
  return (
    <section className="sp-agent-section library-files">
      <label className="library-file-search">
        <span className="sr-only">Search files</span>
        <input
          value={query}
          placeholder="Search files"
          onChange={(event) => onQuery(event.target.value)}
        />
      </label>
      <div className="sp-agent-card">
        {visible.length ? (
          visible.map((file) => (
            <button
              type="button"
              className="sp-agent-row"
              key={file.attachmentId}
              onClick={() => onOpen(file)}
            >
              <span className="sp-agent-file-icon" aria-hidden="true">
                <FileText size={14} />
              </span>
              <span className="sp-agent-row-copy">
                <span className="sp-agent-row-title" title={file.name}>
                  {file.name}
                </span>
                <span className="sp-agent-row-sub">
                  {formatFileSize(file.sizeBytes)}
                  {file.path ? ` · ${file.path}` : ""}
                </span>
              </span>
            </button>
          ))
        ) : (
          <div className="sp-agent-row" style={{ cursor: "default" }}>
            <span className="sp-agent-row-copy">
              <span className="sp-agent-row-title">
                {files.length ? "No files match that search" : "No files in this chat yet"}
              </span>
              <span className="sp-agent-row-sub">
                Files the agent writes in this chat show up here
              </span>
            </span>
          </div>
        )}
      </div>
    </section>
  );
}
