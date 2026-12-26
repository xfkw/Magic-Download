import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
}

val buildAllAbis = project.findProperty("buildAllAbis")?.toString()?.toBoolean() ?: false

val cloudProps = Properties().apply {
    val files = listOf(rootProject.file("local.properties"), rootProject.file("cloud-sync.local.properties"))
    for (f in files) {
        if (f.exists()) {
            f.inputStream().use { load(it) }
        }
    }
}

fun escapeBuildConfigStr(raw: String): String =
    "\"" + raw.replace("\\", "\\\\").replace("\"", "\\\"") + "\""

val defaultCloudSyncUrl = (
    System.getenv("MAGIC_CLOUD_SYNC_URL")
        ?: cloudProps.getProperty("cloudSyncUrl")
        ?: ""
    ).trim()
val defaultCloudSyncToken = (
    System.getenv("MAGIC_CLOUD_SYNC_TOKEN")
        ?: cloudProps.getProperty("cloudSyncToken")
        ?: ""
    ).trim()

android {
    namespace = "com.xfangmin.magicdownload"
    compileSdk = 34

    defaultConfig {
        applicationId = "com.xfangmin.magicdownload"
        minSdk = 24
        targetSdk = 34
        versionCode = 152
        versionName = "1.52"
        buildConfigField("String", "DEFAULT_CLOUD_SYNC_URL", escapeBuildConfigStr(defaultCloudSyncUrl))
        buildConfigField("String", "DEFAULT_CLOUD_SYNC_TOKEN", escapeBuildConfigStr(defaultCloudSyncToken))
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }

    val customKsPath = System.getenv("MAGIC_KEYSTORE_PATH")
    val hasCustomKeystore = !customKsPath.isNullOrBlank() && file(customKsPath).exists()

    signingConfigs {
        if (hasCustomKeystore) {
            create("releaseCustom") {
                storeFile = file(customKsPath!!)
                storePassword = System.getenv("MAGIC_KEYSTORE_PASSWORD") ?: ""
                keyAlias = System.getenv("MAGIC_KEY_ALIAS") ?: ""
                keyPassword = System.getenv("MAGIC_KEY_PASSWORD") ?: ""
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = if (hasCustomKeystore) {
                signingConfigs.getByName("releaseCustom")
            } else {
                signingConfigs.getByName("debug")
            }
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
    }

    splits {
        abi {
            isEnable = true
            reset()
            if (buildAllAbis) {
                include("arm64-v8a", "armeabi-v7a", "x86_64")
                isUniversalApk = true
            } else {
                include("arm64-v8a")
                isUniversalApk = false
            }
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    packaging {
        jniLibs {
            useLegacyPackaging = true
        }
        resources {
            excludes += "/META-INF/{AL2.0,LGPL2.1}"
        }
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.8.6")
    implementation("androidx.lifecycle:lifecycle-viewmodel-compose:2.8.6")
    implementation("androidx.activity:activity-compose:1.9.2")

    implementation(platform("androidx.compose:compose-bom:2024.09.03"))
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.ui:ui-graphics")
    implementation("androidx.compose.ui:ui-tooling-preview")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.material:material-icons-extended")

    implementation("io.coil-kt:coil-compose:2.7.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")

    val youtubedlAndroid = "0.18.1"
    implementation("io.github.junkfood02.youtubedl-android:library:$youtubedlAndroid")
    implementation("io.github.junkfood02.youtubedl-android:ffmpeg:$youtubedlAndroid")
    implementation("io.github.junkfood02.youtubedl-android:aria2c:$youtubedlAndroid")

    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20240303")
    debugImplementation("androidx.compose.ui:ui-tooling")
}
