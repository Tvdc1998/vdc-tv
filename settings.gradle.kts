enableFeaturePreview("TYPESAFE_PROJECT_ACCESSORS")

rootProject.name = "VdC_Studios"

include(":app:phone")
include(":app:tv")
include(":app:webtv")
include(":core")
include(":data")
include(":player:core")
include(":player:local")
include(":setup")
include(":modes:film")
include(":settings")
include(":app:desktop")

pluginManagement {
    repositories {
        gradlePluginPortal()
        mavenCentral()
        google()
    }
}