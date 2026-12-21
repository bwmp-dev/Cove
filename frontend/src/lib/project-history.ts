export function storedProjects(key: string) {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

export function rememberProject(key: string, project: string) {
  try {
    const next = [project, ...storedProjects(key).filter((id) => id !== project)].slice(0, 5);
    localStorage.setItem(key, JSON.stringify(next));
  } catch {
    // Browsers can forbid storage. Opening a project must remain available.
  }
}
