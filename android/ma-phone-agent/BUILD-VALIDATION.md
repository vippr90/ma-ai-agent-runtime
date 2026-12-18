# MA Phone Agent build validation

The Android enrollment request includes a persistent `installationId` UUID.

- The UUID is generated once per app installation and persisted in the app's private preferences.
- Re-enrollment from the same installation reuses that identifier.
- The Cloud Worker can therefore renew the existing device token rather than creating another device row.
- The device token remains encrypted with Android Keystore-backed AES/GCM storage.
- The pairing secret is entered at enrollment time and is not embedded in the APK.

Build with the repository's Android Phone Agent GitHub Actions workflow. Physical-device behavior still requires validation on the target phone.
