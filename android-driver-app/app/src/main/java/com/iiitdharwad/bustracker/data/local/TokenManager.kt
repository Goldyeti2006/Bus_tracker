package com.iiitdharwad.bustracker.data.local

import android.content.Context
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withContext

private val Context.legacyDataStore by preferencesDataStore(name = "bus_tracker_prefs")

class TokenManager(context: Context) {
    private val appContext = context.applicationContext

    private val encryptedPreferences by lazy {
        val masterKey = MasterKey.Builder(appContext)
            .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
            .build()
        EncryptedSharedPreferences.create(
            appContext,
            ENCRYPTED_PREFS_NAME,
            masterKey,
            EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
            EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM
        )
    }

    suspend fun saveToken(token: String) = withContext(Dispatchers.IO) {
        encryptedPreferences.edit().putString(TOKEN_KEY, token).apply()
        // Remove any legacy plaintext copy after the encrypted value is durable.
        appContext.legacyDataStore.edit { it.remove(LEGACY_TOKEN_KEY) }
    }

    suspend fun getToken(): String? = withContext(Dispatchers.IO) {
        encryptedPreferences.getString(TOKEN_KEY, null) ?: migrateLegacyToken()
    }

    suspend fun clearToken() = clearSession()

    suspend fun clearSession() = withContext(Dispatchers.IO) {
        encryptedPreferences.edit().clear().apply()
        appContext.legacyDataStore.edit { it.clear() }
    }

    private suspend fun migrateLegacyToken(): String? {
        val legacyToken = appContext.legacyDataStore.data.first()[LEGACY_TOKEN_KEY]
        if (!legacyToken.isNullOrBlank()) {
            encryptedPreferences.edit().putString(TOKEN_KEY, legacyToken).apply()
            appContext.legacyDataStore.edit { it.remove(LEGACY_TOKEN_KEY) }
        }
        return legacyToken
    }

    suspend fun saveBackendUrl(url: String) = withContext(Dispatchers.IO) {
        encryptedPreferences.edit().putString(BACKEND_URL_KEY, url).apply()
    }

    suspend fun getBackendUrl(default: String = "https://bus-tracker-1-yjra.onrender.com"): String =
        withContext(Dispatchers.IO) {
            encryptedPreferences.getString(BACKEND_URL_KEY, null) ?: default
        }

    private companion object {
        const val ENCRYPTED_PREFS_NAME = "bus_tracker_secure_prefs"
        const val TOKEN_KEY = "jwt_token"
        const val BACKEND_URL_KEY = "backend_url"
        val LEGACY_TOKEN_KEY = stringPreferencesKey("jwt_token")
    }
}
