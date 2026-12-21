import { Link } from "@tanstack/react-router";

const sections = {
  general: "General",
  domains: "Domains",
  limits: "Resource limits",
  source: "Source",
  environment: "Environment variables",
  networking: "Networking",
  hooks: "Deployment hooks",
  registry: "Registry",
  backups: "Backups",
  previews: "Previews",
  "deployment-safety": "Deployment safety",
  "configuration-history": "Change history",
  troubleshooting: "Troubleshooting",
  preflight: "Preflight",
};

const fieldPages = new Map<string, keyof typeof sections>([
  ["name", "general"], ["kind", "general"], ["job_service", "general"],
  ["limits", "limits"], ["source", "source"], ["compose", "source"],
  ["variables", "environment"], ["environment", "environment"], ["file_secrets", "environment"],
  ["routes", "domains"], ["hooks", "hooks"], ["guarded_deploy", "deployment-safety"],
  ["networks", "networking"], ["private_network", "networking"], ["registry_credentials", "registry"],
  ["backup_credentials_and_configuration", "backups"],
]);

export function ConfigurationLinks({ resourceId, fields = [], pages = [] }: {
  resourceId: string;
  fields?: string[];
  pages?: (keyof typeof sections)[];
}) {
  const targets = new Set(pages);
  for (const field of fields) {
    const page = fieldPages.get(field.split(".")[0] ?? "");
    if (page) targets.add(page);
  }
  if (!targets.size) return null;
  return <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
    {Array.from(targets, page => <Link key={page} className="py-1 text-fg-muted underline underline-offset-4 hover:text-fg"
      to={`/resources/$resourceId/${page}`} params={{ resourceId }}>{sections[page]}</Link>)}
  </div>;
}
