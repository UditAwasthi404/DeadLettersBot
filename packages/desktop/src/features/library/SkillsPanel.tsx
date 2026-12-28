import { useCallback, useEffect, useState } from "react";
import { CraftedEmptyState } from "../empty/CraftedEmptyState.tsx";
import { ShimmerRows } from "../empty/ShimmerRows.tsx";

export type SkillCard = {
  id: string;
  name: string;
  description: string;
  parameters: Array<{ name: string; description: string; example?: string }>;
};

type SkillsPanelProps = {
  onRunPrompt?: (prompt: string) => void;
};

export function SkillsPanel({ onRunPrompt }: SkillsPanelProps) {
  const [skills, setSkills] = useState<SkillCard[]>([]);
  const [openId, setOpenId] = useState("");
  const [params, setParams] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const rows = ((await window.agentOS.skills?.list()) ?? []) as SkillCard[];
      setSkills(Array.isArray(rows) ? rows : []);
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function runSkill(skill: SkillCard) {
    try {
      const result = (await window.agentOS.skills?.run(skill.id, params)) as
        | { ok?: boolean; error?: string }
        | undefined;
      if (result && result.ok === false) {
        setError(result.error ?? "Could not run that skill.");
        return;
      }
      onRunPrompt?.(skill.description || skill.name);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function removeSkill(id: string) {
    await window.agentOS.skills?.delete(id);
    await refresh();
  }

  return (
    <section className="dlb-library-panel" data-testid="skills-panel">
      <header>
        <h3>Skills</h3>
        <p>Saved runs you can play again.</p>
      </header>
      {error ? (
        <p className="onboarding-error" role="alert">
          {error}
        </p>
      ) : null}
      {loading ? <ShimmerRows label="Loading skills" /> : null}
      {!loading && !skills.length ? (
        <CraftedEmptyState
          title="No skills yet"
          description="Save a finished run as a skill and play it again from here."
        />
      ) : null}
      {!loading
        ? skills.map((skill) => (
            <article className="dlb-soft-card" key={skill.id}>
              <h4>{skill.name}</h4>
              <p>{skill.description}</p>
              {openId === skill.id ? (
                <div className="dlb-skill-params">
                  {skill.parameters.map((parameter) => (
                    <label key={parameter.name}>
                      {parameter.name}
                      <input
                        aria-label={parameter.name}
                        value={params[parameter.name] ?? ""}
                        placeholder={parameter.example ?? parameter.description}
                        onChange={(event) =>
                          setParams((current) => ({
                            ...current,
                            [parameter.name]: event.target.value,
                          }))
                        }
                      />
                    </label>
                  ))}
                </div>
              ) : null}
              <div className="dlb-card-actions">
                <button
                  type="button"
                  onClick={() => setOpenId((current) => (current === skill.id ? "" : skill.id))}
                >
                  {openId === skill.id ? "Hide parameters" : "Inspect parameters"}
                </button>
                <button type="button" className="is-primary" onClick={() => void runSkill(skill)}>
                  Run
                </button>
                <button
                  type="button"
                  className="is-danger"
                  onClick={() => void removeSkill(skill.id)}
                >
                  Delete
                </button>
              </div>
            </article>
          ))
        : null}
    </section>
  );
}
