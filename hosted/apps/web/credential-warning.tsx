import { editable } from "../../packages/compiler/model.ts";
import { firstCredential } from "../../packages/github/source.ts";
import { useWorkspace } from "./workspace.tsx";

type Finding = ReturnType<typeof firstCredential>;

export function CredentialWarning({
  finding,
  pending = false,
  busy = false,
  local = false,
}: {
  finding: Finding;
  pending?: boolean;
  busy?: boolean;
  local?: boolean;
}) {
  const { show, code, files } = useWorkspace();
  if (!finding) return null;
  const { path, line, column } = finding;
  const brief = path === "BRIEF.md";
  const jump = !pending && editable(path) && Object.hasOwn(files, path);
  return (
    <section role="alert" className="stack small warning credential-warning">
      <strong>Possible credential in {pending ? "the pending save" : "this project"}</strong>
      <span>
        <bdi>{path}</bdi> · Line {line}
      </span>
      <p>
        {pending
          ? "These are the earlier approved files. Check the private repository before clearing the pending save. New edits stay separate."
          : brief
            ? "This saved brief is read-only. In Drafts, choose Duplicate draft to keep your edits without the old brief or its repository. Check the original repository before sharing it."
            : local
              ? "Remove any private value before sharing your ZIP. Downloads include the current files."
              : "Remove the private value before saving. Use a reference or fictional example instead. A ZIP still includes the current files."}
      </p>
      {jump && (
        <div>
          <button
            disabled={busy}
            onClick={() => {
              show(null);
              code(path, line, column);
            }}
          >
            Review line {line}
          </button>
        </div>
      )}
    </section>
  );
}
