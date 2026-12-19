# The 0.1.0 debug client does not enable shrinking. Keep the JS bridge in case
# a release build later turns minification on.
-keepclassmembers class com.hearth.client.HearthBridge {
    @android.webkit.JavascriptInterface <methods>;
}
-keepattributes JavascriptInterface
