import { OptionDefaults } from 'typedoc';

const generatedTags = ['@export', '@memberof'];

export default {
  name: 'Vertex API Client',
  entryPoints: ['./index.ts'],
  theme: 'default',
  excludePrivate: true,
  excludeProtected: true,
  excludeInternal: true,
  includeVersion: false,
  gitRevision: 'master',
  hideGenerator: true,
  readme: 'none',
  out: 'docs',
  blockTags: [...OptionDefaults.blockTags, ...generatedTags],
  excludeTags: [...OptionDefaults.excludeTags, ...generatedTags],
};
