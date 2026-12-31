#!/usr/bin/env node

const hasSigningCreds = (key) => {
  const value = process.env[key]
  return typeof value === 'string' && value.trim().length > 0
}

const hasApiKeyNotary =
  hasSigningCreds('APPLE_API_KEY') &&
  hasSigningCreds('APPLE_API_KEY_ID') &&
  hasSigningCreds('APPLE_API_ISSUER')

const hasAppleIdNotary =
  hasSigningCreds('APPLE_ID') &&
  hasSigningCreds('APPLE_APP_SPECIFIC_PASSWORD') &&
  hasSigningCreds('APPLE_TEAM_ID')

const hasCertCreds =
  hasSigningCreds('CSC_NAME') || (hasSigningCreds('CSC_LINK') && hasSigningCreds('CSC_KEY_PASSWORD'))

const missing = []
if (!hasCertCreds) {
  missing.push('CSC_NAME (or CSC_LINK + CSC_KEY_PASSWORD)')
}
if (!hasApiKeyNotary && !hasAppleIdNotary) {
  missing.push(
    'APPLE_API_KEY + APPLE_API_KEY_ID + APPLE_API_ISSUER (or APPLE_ID + APPLE_APP_SPECIFIC_PASSWORD + APPLE_TEAM_ID)'
  )
}

if (missing.length > 0) {
  // Allow local ad-hoc validation but fail production release before unsigned/unnotarized package can appear successful.
  console.error('Missing required macOS release signing environment variables:')
  for (const key of missing) {
    console.error(`- ${key}`)
  }
  console.error('')
  console.error('Use `pnpm build:mac` for local ad-hoc builds, or provide the')
  console.error('Developer ID + notarization credentials before running the')
  console.error('production release build.')
  process.exit(1)
}
