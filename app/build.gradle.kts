plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("com.google.gms.google-services")
}

android {
    namespace = "io.github.afsalachuofficialsketch.sendtophone"
    compileSdk = 34

    defaultConfig {
        applicationId = "io.github.afsalachuofficialsketch.sendtophone"
        minSdk = 26
        targetSdk = 34
        versionCode = 1
        versionName = "1.0.0"
    }

    // Release builds are signed with a private key that lives only in GitHub Actions secrets.
    // The build stops if the key is missing, so an APK is never signed with a throwaway key.
    signingConfigs {
        create("release") {
            val keystorePath = System.getenv("STP_KEYSTORE_FILE")
            val keystorePassword = System.getenv("STP_KEYSTORE_PASSWORD")
            val alias = System.getenv("STP_KEY_ALIAS")
            if (keystorePath != null && keystorePassword != null && alias != null) {
                storeFile = file(keystorePath)
                storePassword = keystorePassword
                keyAlias = alias
                keyPassword = keystorePassword
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName("release")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
}

tasks.configureEach {
    if (name == "validateSigningRelease") {
        doFirst {
            check(System.getenv("STP_KEYSTORE_FILE") != null) { "Signing key missing: set the STP_* secrets." }
        }
    }
}

dependencies {
    implementation(platform("com.google.firebase:firebase-bom:33.1.2"))
    implementation("com.google.firebase:firebase-messaging")
}
