plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.android)
}

android {
    namespace = "com.vdc.webtv"
    compileSdk = Versions.COMPILE_SDK
    buildToolsVersion = Versions.BUILD_TOOLS

    defaultConfig {
        applicationId = "com.vdcstudios.webtv"
        minSdk = Versions.MIN_SDK
        targetSdk = Versions.TARGET_SDK
        versionCode = Versions.APP_CODE
        versionName = Versions.APP_NAME
    }

    buildTypes {
        named("debug") {
            applicationIdSuffix = ".debug"
        }
        named("release") {
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName("debug")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

kotlin {
    compilerOptions {
        jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17)
    }
}

dependencies {
    implementation(libs.androidx.appcompat)
}

val tizenDir = rootProject.file("app/tizen")
val webAssetsDir = layout.projectDirectory.dir("src/main/assets/web")

val buildWebApp by tasks.registering(Exec::class) {
    workingDir = tizenDir
    val isWindows = System.getProperty("os.name").lowercase().contains("windows")
    if (isWindows) {
        commandLine("cmd", "/c", "npm", "run", "build")
    } else {
        commandLine("npm", "run", "build")
    }
}

val syncWebAssets by tasks.registering(Sync::class) {
    dependsOn(buildWebApp)
    from(tizenDir.resolve("dist"))
    into(webAssetsDir)
}

if (providers.gradleProperty("syncTizenAssets").orNull == "true") {
    tasks.named("preBuild") {
        dependsOn(syncWebAssets)
    }
}
