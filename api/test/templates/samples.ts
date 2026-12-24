import type { RepositorySnapshot } from '../../src/templates/template';

const node = (values: object = {}) => ({
  'package.json': JSON.stringify({ name: 'tienda', version: '1.4.0', ...values }),
  'package-lock.json': '{}',
});

const repository = (
  name: string,
  files: Record<string, string>,
  values: Partial<RepositorySnapshot> = {},
): RepositorySnapshot => ({
  fullName: `Ejemplo/${name}`,
  private: true,
  defaultBranch: 'main',
  files,
  ...values,
});

export const samples = {
  server: {
    repository: repository('Tienda-API', { ...node(), Dockerfile: 'FROM node:24-alpine' }),
    settings: {
      environments: {
        pre: { branch: 'develop', url: 'https://pre-api.tienda.example.com/health' },
        pro: { url: 'https://api.tienda.example.com/health' },
      },
    },
  },
  vercel: { repository: repository('tienda-web', node()), settings: {} },
  render: { repository: repository('tienda-avisos', node()), settings: {} },
  mobile: {
    repository: repository('tienda-app', {
      ...node(),
      'android/gradlew': '#!/bin/sh',
      'ios/App/App/Info.plist': '<plist/>',
    }),
    settings: { environments: { pre: { script: 'build:pre' }, pro: {} } },
  },
  npm: {
    repository: repository(
      'precios',
      node({
        name: '@ejemplo/precios',
        repository: { type: 'git', url: 'git+https://github.com/Ejemplo/precios.git' },
      }),
      { private: false },
    ),
    settings: {},
  },
} satisfies Record<string, { repository: RepositorySnapshot; settings: unknown }>;

export const currentPre = `name: "🚀 Deploy PRE (staging → test)"
on:
  push:
    branches: [staging]
  workflow_dispatch:
    inputs:
      ref:
        description: 'Tag, branch or commit to deploy to PRE'
        required: true
        default: staging
        type: string
jobs:
  deploy:
    runs-on: [self-hosted, pi, pre]
    steps:
      - run: echo "\${{ secrets.GITHUB_TOKEN }}" | docker login ghcr.io --password-stdin
      - run: ./cleanup.sh
        env:
          GH_TOKEN: \${{ secrets.GHCR_CLEANUP_TOKEN }}
`;

export const currentPro = `name: "🟢 Deploy PROD (tag → producción)"
on:
  push:
    tags: ['v*']
  workflow_dispatch:
    inputs:
      tag:
        description: 'Existing tag to deploy (vX.Y.Z)'
        required: true
        type: string
jobs:
  deploy:
    runs-on: [self-hosted, pi, prod]
    steps:
      - run: ./deploy.sh
`;

export const currentRelease = `name: Release
on:
  workflow_dispatch:
    inputs:
      mode:
        required: true
        default: prod
        type: choice
        options: [prod, pre, both]
jobs:
  release:
    runs-on: ubuntu-latest
    steps:
      - run: ./release.sh
`;
