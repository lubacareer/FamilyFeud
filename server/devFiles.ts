/** Vite matches absolute paths. A parent checkout may itself be named "data" or "server". */
export function devFileDeny(root: string): string[] {
  const literalRoot = root
    .replaceAll('\\', '/')
    .replace(/\/$/, '')
    .replace(/[[\]{}()*?!+@]/g, '\\$&')
  return [
    '.env',
    '.env.*',
    '**/.git/**',
    '**/*.pem',
    '**/*.crt',
    ...['data', 'server', 'tests', 'scripts'].map(
      (dir) => literalRoot + '/' + dir + '/**',
    ),
  ]
}
