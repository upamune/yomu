plugins {
    id("com.android.application") version "9.2.1"
    id("org.jetbrains.kotlin.plugin.compose") version "2.2.10"
    id("org.jetbrains.kotlin.plugin.serialization") version "2.2.10"
}

android {
    namespace = "app.yomu"
    compileSdk = 36
    defaultConfig {
        applicationId = "app.yomu"
        minSdk = 28
        targetSdk = 36
        val release = rootProject.file("../../VERSION").readText().trim()
        val (major, minor, patch) = release.split(".").map(String::toInt)
        require(major in 0..2099 && minor in 0..999 && patch in 0..999)
        versionName = release
        versionCode = major * 1_000_000 + minor * 1_000 + patch
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    buildFeatures {
        compose = true
        buildConfig = true
    }
    buildTypes {
        debug {
            applicationIdSuffix = ".debug"
        }
    }
}

dependencies {
    implementation("androidx.media3:media3-exoplayer:1.9.5")
    implementation("androidx.media3:media3-session:1.9.5")
    implementation(platform("androidx.compose:compose-bom:2025.11.01"))
    implementation("androidx.activity:activity-compose:1.11.0")
    implementation("androidx.lifecycle:lifecycle-viewmodel-compose:2.10.0")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.10.0")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.material3.adaptive:adaptive:1.2.0")
    implementation("androidx.window:window:1.5.1")
    implementation("com.journeyapps:zxing-android-embedded:4.3.0")
    implementation("io.coil-kt:coil-compose:2.7.0")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    implementation("org.jetbrains.kotlinx:kotlinx-serialization-json:1.9.0")
    testImplementation("junit:junit:4.13.2")
    testImplementation("com.squareup.okhttp3:mockwebserver:4.12.0")
}

// The integration suite drives an in-memory TypeScript host and the real Blood executable.
if (providers.gradleProperty("withHost").isPresent) {
    android.sourceSets.getByName("test").kotlin.srcDir("src/hostTest/java")
}
