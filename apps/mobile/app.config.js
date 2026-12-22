const { withAndroidManifest } = require('expo/config-plugins');

module.exports = ({ config }) => {
  if (process.env.EXPO_PUBLIC_DEMO !== '1') return config;
  return withAndroidManifest(config, app => {
    app.modResults.manifest.application[0].$['android:usesCleartextTraffic'] = 'true';
    return app;
  });
};
