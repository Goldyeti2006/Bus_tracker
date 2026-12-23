package com.iiitdharwad.bustracker

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.ui.Modifier
import com.iiitdharwad.bustracker.data.local.TokenManager
import com.iiitdharwad.bustracker.data.repository.ApiRepository
import com.iiitdharwad.bustracker.data.repository.SocketManager
import com.iiitdharwad.bustracker.ui.theme.BusTrackerTheme

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val app = application as BusTrackerApplication
        val tokenManager = app.tokenManager
        val apiRepository = ApiRepository(tokenManager, "https://bus-tracker-1-yjra.onrender.com")
        val socketManager = SocketManager.getInstance(tokenManager, "https://bus-tracker-1-yjra.onrender.com")
        BusTrackerApplication.initSingletons(apiRepository, socketManager)

        setContent {
            BusTrackerTheme {
                Surface(
                    modifier = Modifier.fillMaxSize(),
                    color = MaterialTheme.colorScheme.background
                ) {
                    com.iiitdharwad.bustracker.NavGraph(
                        apiRepository = apiRepository,
                        socketManager = socketManager,
                        tokenManager = tokenManager,
                        onSessionReady = { token ->
                            apiRepository.updateTokenCache(token)
                            socketManager.connect(token)
                        }
                    )
                }
            }
        }
    }
}
