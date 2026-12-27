import type { EntityModelListItem } from '../api';

/** A model's name with its versions, the newest first. */
export interface ModelGroup {
  name: string;
  versions: number[];
}

/** The models by name, sorted. `filter` is a part of the name, in any case; blanks around it do not count. */
export function modelGroups(items: EntityModelListItem[], filter: string): ModelGroup[] {
  const needle = filter.trim().toLowerCase();
  const byName = new Map<string, number[]>();
  for (const { modelName, modelVersion } of items) {
    if (!modelName.toLowerCase().includes(needle)) continue;
    const versions = byName.get(modelName);
    if (versions) versions.push(modelVersion);
    else byName.set(modelName, [modelVersion]);
  }
  return [...byName]
    .map(([name, versions]) => ({ name, versions: versions.sort((a, b) => b - a) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
