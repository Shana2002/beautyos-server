export default ({ config }) => {
  const id = process.env.EAS_PROJECT_ID
  const bundleIdentifier = process.env.BEAUTYOS_IOS_BUNDLE_ID
  if (id) {
    const stage = process.env.EXPO_PUBLIC_ENVIRONMENT
    if (
      !['staging', 'production'].includes(stage) ||
      !/^https:\/\/api\.[a-z0-9.-]+\.[a-z]{2,}$/.test(process.env.EXPO_PUBLIC_API_ORIGIN ?? '') ||
      !bundleIdentifier ||
      Object.keys(process.env).some(
        (k) =>
          k.startsWith('EXPO_PUBLIC_') &&
          ![
            'EXPO_PUBLIC_ENVIRONMENT',
            'EXPO_PUBLIC_API_ORIGIN',
            'EXPO_PUBLIC_UPDATE_REPOSITORY',
          ].includes(k),
      )
    )
      throw Error('Check EAS environment and API origins')
    if (
      process.env.EAS_BUILD_PROFILE &&
      process.env.EAS_BUILD_PROFILE !== (stage === 'production' ? 'production' : 'preview')
    )
      throw Error('Wrong build environment')
  }
  if (id && !/^[0-9a-f]{8}-[0-9a-f-]{27}$/.test(id)) throw Error('Check the EAS project ID')
  if (bundleIdentifier && !/^[a-zA-Z][\w-]+(?:\.[\w-]+){2,}$/.test(bundleIdentifier))
    throw Error('Invalid iOS identifier')
  return {
    ...config,
    android: {
      ...config.android,
      permissions:
        !id &&
        process.env.EXPO_PUBLIC_ENVIRONMENT === 'staging' &&
        process.env.EXPO_PUBLIC_ANDROID_DEVELOPMENT === '1'
          ? config.android.permissions
          : [],
      ...(id ? { blockedPermissions: ['android.permission.REQUEST_INSTALL_PACKAGES'] } : {}),
      package:
        config.android.package +
        (process.env.EXPO_PUBLIC_ENVIRONMENT === 'production' ? '.production' : ''),
    },
    ios: { ...config.ios, ...(bundleIdentifier ? { bundleIdentifier } : {}) },
    ...(id
      ? {
          extra: { eas: { projectId: id } },
          updates: { ...config.updates, enabled: true, url: 'https://u.expo.dev/' + id },
        }
      : {}),
  }
}
