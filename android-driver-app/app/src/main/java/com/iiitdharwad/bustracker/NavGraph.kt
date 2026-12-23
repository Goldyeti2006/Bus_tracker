package com.iiitdharwad.bustracker

import androidx.compose.runtime.Composable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import com.iiitdharwad.bustracker.data.local.TokenManager
import com.iiitdharwad.bustracker.data.repository.ApiRepository
import com.iiitdharwad.bustracker.data.repository.SocketManager
import com.iiitdharwad.bustracker.service.GpsForegroundService
import com.iiitdharwad.bustracker.ui.busselection.BusSelectionScreen
import com.iiitdharwad.bustracker.ui.busselection.BusSelectionViewModel
import com.iiitdharwad.bustracker.ui.login.LoginScreen
import com.iiitdharwad.bustracker.ui.login.LoginViewModel
import com.iiitdharwad.bustracker.ui.tracking.TrackingScreen
import com.iiitdharwad.bustracker.ui.tracking.TrackingViewModel
import kotlinx.coroutines.launch

@Composable
fun NavGraph(
    apiRepository: ApiRepository,
    socketManager: SocketManager,
    tokenManager: TokenManager,
    onSessionReady: (String) -> Unit
) {
    val navController = rememberNavController()
    val loginVm: LoginViewModel = viewModel { LoginViewModel(apiRepository, tokenManager, socketManager) }
    val busSelVm: BusSelectionViewModel = viewModel { BusSelectionViewModel(apiRepository) }
    val trackingVm: TrackingViewModel = viewModel { TrackingViewModel(apiRepository, socketManager) }
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var startupComplete by remember { mutableStateOf(false) }
    var startupError by remember { mutableStateOf<String?>(null) }
    var startDestination by remember { mutableStateOf<String?>(null) }

    // Run the restore gate, then retry from a button on transient (network) failures.
    // Rejected tokens are cleared by the repository, so a retry after that will
    // observe a null token and route to login instead of bypassing authentication.
    var retryTick by remember { mutableStateOf(0) }
    var roleDenied by remember { mutableStateOf(false) }
    LaunchedEffect(retryTick) {
        startupError = null
        roleDenied = false
        val savedToken = tokenManager.getToken()
        if (savedToken.isNullOrBlank()) {
            startDestination = "login"
            startupComplete = true
        } else {
            apiRepository.updateTokenCache(savedToken)
            val result = apiRepository.validateSession()
            when {
                result.isSuccess -> {
                    startDestination = "bus_selection"
                    onSessionReady(savedToken)
                    startupComplete = true
                }
                tokenManager.getToken() == null -> {
                    // The server rejected the token. No refresh-token flow exists.
                    startDestination = "login"
                    startupComplete = true
                }
                result.exceptionOrNull() is retrofit2.HttpException &&
                    (result.exceptionOrNull() as retrofit2.HttpException).code() == 403 -> {
                    // Valid token, but not a driver account. Keep it (it may still be used
                    // elsewhere) but offer a way to sign in with a different account.
                    apiRepository.updateTokenCache(null)
                    roleDenied = true
                    startupError = "This account is not authorized to use the driver app. Contact an administrator."
                }
                else -> {
                    // Transient failure: keep the encrypted token for a later retry, but do
                    // not enter the protected UI and do not clear the session.
                    apiRepository.updateTokenCache(null)
                    startupError = "Unable to verify your session. Check your connection and try again."
                }
            }
        }
    }

    // Mid-session 401: the repository cleared the rejected token and signals here.
    // Navigate back to login the same way an explicit logout does.
    var sessionExpired by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        apiRepository.onAuthenticationExpired = { sessionExpired = true }
    }
    DisposableEffect(Unit) {
        onDispose { apiRepository.onAuthenticationExpired = null }
    }
    LaunchedEffect(sessionExpired) {
        if (sessionExpired) {
            GpsForegroundService.stopService(context)
            socketManager.disconnect()
            trackingVm.resetState()
            navController.navigate("login") {
                popUpTo(0) { inclusive = true }
                launchSingleTop = true
            }
            sessionExpired = false
        }
    }

    if (!startupComplete) {
        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            if (startupError == null) {
                CircularProgressIndicator()
            } else {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Text(startupError!!)
                    if (roleDenied) {
                        TextButton(onClick = {
                            scope.launch {
                                tokenManager.clearSession()
                                roleDenied = false
                                startupError = null
                                startDestination = "login"
                                startupComplete = true
                            }
                        }) { Text("Sign in with a different account") }
                    } else {
                        TextButton(onClick = { retryTick++ }) { Text("Try again") }
                    }
                }
            }
        }
        return
    }

    /**
     * Shared logout handler:
     * - Stops GPS service if running
     * - Leaves socket room
     * - Clears auth token
     * - Resets ViewModel state
     * - Navigates to login screen (clearing back stack)
     */
    val onLogout: () -> Unit = {
        val busId = trackingVm.ui.value.busId
        GpsForegroundService.stopService(context)
        if (busId != 0) {
            socketManager.leaveBusRoom(busId)
        }
        socketManager.disconnect()
        trackingVm.resetState()
        apiRepository.updateTokenCache(null)
        scope.launch {
            tokenManager.clearSession()
            navController.navigate("login") {
                popUpTo(0) { inclusive = true }
                launchSingleTop = true
            }
        }
    }

    NavHost(navController = navController, startDestination = startDestination!!) {
        composable("login") {
            LoginScreen(
                viewModel = loginVm,
                onLoginSuccess = {
                    navController.navigate("bus_selection") {
                        popUpTo("login") { inclusive = true }
                    }
                }
            )
        }
        composable("bus_selection") {
            BusSelectionScreen(
                viewModel = busSelVm,
                onNavigateToTracking = { bus ->
                    trackingVm.prepareTrip(context.applicationContext, bus)
                    navController.navigate("tracking")
                },
                onLogout = onLogout
            )
        }
        composable("tracking") {
            TrackingScreen(
                viewModel = trackingVm,
                onTripEnded = {
                    navController.navigate("bus_selection") {
                        popUpTo("tracking") { inclusive = true }
                    }
                },
                onLogout = onLogout
            )
        }
    }
}
