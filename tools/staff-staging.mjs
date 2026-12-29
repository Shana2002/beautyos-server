import { execFileSync } from 'node:child_process'

// Set these only for this Metro process. Local development and EAS keep their own settings.
execFileSync(
  process.execPath,
  ['../../node_modules/expo/bin/cli', 'start', '--go', '--lan', ...process.argv.slice(2)],
  {
    cwd: new URL('../apps/staff/', import.meta.url),
    stdio: 'inherit',
    env: {
      ...process.env,
      EXPO_PUBLIC_ENVIRONMENT: 'staging',
      EXPO_PUBLIC_API_ORIGIN: 'https://api.stage.beautyos.bytelooptechnologies.com',
    },
  },
)
