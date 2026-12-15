import org.jetbrains.compose.desktop.application.dsl.TargetFormat

plugins {
    alias(libs.plugins.kotlin.jvm)
    alias(libs.plugins.compose.multiplatform)
    alias(libs.plugins.kotlin.compose.compiler)
    alias(libs.plugins.kotlin.serialization)
}

dependencies {
    // Compose Multiplatform Desktop
    implementation(compose.desktop.currentOs)
    implementation(compose.material3)
    implementation(compose.materialIconsExtended)

    // Jellyfin SDK (pure Kotlin, no Android dependency)
    implementation(libs.jellyfin.core)

    // Networking
    implementation(libs.okhttp)

    // Serialization
    implementation(libs.kotlinx.serialization.json)

    // Coroutines
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-swing:1.10.2")

    // JNA for native libmpv loading
    implementation("net.java.dev.jna:jna:5.14.0")
    implementation("net.java.dev.jna:jna-platform:5.14.0")

    // Image loading (Coil for Compose Multiplatform)
    implementation(libs.coil.compose)
    implementation(libs.coil.network.okhttp)
    implementation(libs.coil.network.cache.control)

    // Navigation (Compose Multiplatform navigation)
    implementation("org.jetbrains.androidx.navigation:navigation-compose:2.8.0-alpha13")

    // Lifecycle ViewModel for Compose
    implementation("org.jetbrains.androidx.lifecycle:lifecycle-viewmodel-compose:2.8.4")
    implementation("org.jetbrains.androidx.lifecycle:lifecycle-runtime-compose:2.8.4")

    // SQLDelight for desktop database (alternative to Room)
    implementation(libs.sqldelight.jvm)

    // Paging (Compose Multiplatform)
    implementation("app.cash.paging:paging-compose-common:3.3.0-alpha02-0.5.1")
}

compose.desktop {
    application {
        mainClass = "com.vdc.tv.desktop.MainKt"

        nativeDistributions {
            targetFormats(TargetFormat.Dmg, TargetFormat.Msi, TargetFormat.Deb)
            packageName = "VdC-TV"
            packageVersion = Versions.APP_NAME
            description = "VdC TV Desktop - Jellyfin Client"
            vendor = "VdC Studios"

            windows {
                menuGroup = "VdC TV"
                upgradeUuid = "8a7e5c3d-1b2f-4a6e-9d0c-5f8e7a3b1c2d"
                iconFile.set(project.file("src/main/resources/icon.ico"))
            }

            macOS {
                iconFile.set(project.file("src/main/resources/icon.icns"))
                bundleID = "com.vdcstudios.jellyfin.desktop"
            }

            linux {
                iconFile.set(project.file("src/main/resources/icon.png"))
            }
        }
    }
}
