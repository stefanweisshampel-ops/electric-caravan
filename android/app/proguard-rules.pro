# R8-Regeln für die Release-Version. Die Bibliotheken (AndroidX, Compose, Glance) bringen ihre eigenen Regeln mit.
# Hier steht nur, was die App selbst zusätzlich braucht.

# Zeilennummern behalten, damit Absturzberichte in der Play Console lesbar sind.
# Der Dateiname wird trotzdem verschleiert.
-keepattributes SourceFile,LineNumberTable
-renamesourcefileattribute SourceFile

# WorkManager 2.7.1 und Room 2.2.5 kommen mit Glance (Widget) mit. Ihre eigenen Regeln behalten nur die Klassennamen,
# nicht die Konstruktoren, die sie per Reflection aufrufen. Ohne diese Regeln stürzt die App beim Start ab
# („Failed to create an instance of androidx.work.impl.WorkDatabase“).
-keep class * extends androidx.room.RoomDatabase { <init>(); }
-keep class * extends androidx.work.InputMerger { public <init>(); }

# Hinweis: Die Website spricht mit der App über WebViewCompat.addWebMessageListener("GLNative") und JSON-Texte.
# Das braucht keine Regel (kein @JavascriptInterface, keine Reflection).
