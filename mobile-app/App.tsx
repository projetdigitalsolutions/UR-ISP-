import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, Platform, Pressable, SafeAreaView, StatusBar, StyleSheet, Text, View } from 'react-native';
import { WebView, WebViewNavigation } from 'react-native-webview';

const PORTAL_URL = 'https://www.urisp.asia/';
const ALLOWED_HOSTS = new Set(['www.urisp.asia', 'urisp.asia']);

export default function App() {
  const webView = useRef<WebView>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [canGoBack, setCanGoBack] = useState(false);
  const [pageTitle, setPageTitle] = useState('UR ISP Portal');

  const onNavigationStateChange = useCallback((nav: WebViewNavigation) => {
    setCanGoBack(nav.canGoBack);
    setPageTitle(nav.title?.trim() || 'UR ISP Portal');
  }, []);

  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (canGoBack) { webView.current?.goBack(); return true; }
      return false;
    });
    return () => subscription.remove();
  }, [canGoBack]);

  const reload = () => { setFailed(false); setLoading(true); webView.current?.reload(); };

  return (
    <SafeAreaView style={styles.root}>
      <StatusBar barStyle="light-content" backgroundColor="#123b78" />
      <View style={styles.header}>
        <View style={styles.brandWrap}>
          <Text style={styles.brand}>UR-ISP</Text>
          <Text numberOfLines={1} style={styles.subtitle}>{pageTitle}</Text>
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel="Refresh Portal" onPress={reload} style={styles.refresh}>
          <Text style={styles.refreshText}>Refresh</Text>
        </Pressable>
      </View>
      <View style={styles.webArea}>
        <WebView
          ref={webView}
          source={{ uri: PORTAL_URL }}
          style={styles.web}
          javaScriptEnabled
          domStorageEnabled
          sharedCookiesEnabled
          thirdPartyCookiesEnabled
          originWhitelist={['https://*']}
          onShouldStartLoadWithRequest={(request) => {
            try {
              const url = new URL(request.url);
              if (url.protocol !== 'https:') return false;
              return ALLOWED_HOSTS.has(url.hostname) || url.hostname.endsWith('.supabase.co');
            } catch { return false; }
          }}
          onLoadStart={() => { setLoading(true); setFailed(false); }}
          onLoadEnd={() => setLoading(false)}
          onError={() => { setLoading(false); setFailed(true); }}
          onHttpError={(event) => {
            if (event.nativeEvent.statusCode >= 500) { setLoading(false); setFailed(true); }
          }}
          onNavigationStateChange={onNavigationStateChange}
          pullToRefreshEnabled={Platform.OS === 'android'}
          allowsBackForwardNavigationGestures
          setSupportMultipleWindows={false}
          javaScriptCanOpenWindowsAutomatically={false}
          cacheEnabled
        />
        {loading && <View pointerEvents="none" style={styles.loading}>
          <ActivityIndicator size="large" color="#1769aa" />
          <Text style={styles.loadingText}>UR ISP Portal ကို ဖွင့်နေပါတယ်...</Text>
        </View>}
        {failed && !loading && <View style={styles.errorPanel}>
          <Text style={styles.errorTitle}>Portal ချိတ်ဆက်မှု မအောင်မြင်ပါ</Text>
          <Text style={styles.errorCopy}>Internet connection ကို စစ်ဆေးပြီး ပြန်ဖွင့်ပါ။</Text>
          <Pressable onPress={reload} style={styles.retry}><Text style={styles.retryText}>ပြန်လည်ကြိုးစားမည်</Text></Pressable>
        </View>}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#f3f6fb' },
  header: { minHeight: 58, paddingHorizontal: 16, paddingVertical: 8, backgroundColor: '#123b78', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  brandWrap: { flex: 1, paddingRight: 12 },
  brand: { color: '#fff', fontSize: 17, fontWeight: '900', letterSpacing: 0.5 },
  subtitle: { color: '#d9e8fb', fontSize: 10, marginTop: 2 },
  refresh: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 9, backgroundColor: '#ffffff22' },
  refreshText: { color: '#fff', fontSize: 12, fontWeight: '800' },
  webArea: { flex: 1, backgroundColor: '#fff' },
  web: { flex: 1, backgroundColor: '#fff' },
  loading: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center', backgroundColor: '#f3f6fb' },
  loadingText: { marginTop: 12, color: '#52647a', fontSize: 13 },
  errorPanel: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center', padding: 24, backgroundColor: '#f3f6fb' },
  errorTitle: { fontSize: 17, fontWeight: '800', color: '#17243a', textAlign: 'center' },
  errorCopy: { marginTop: 8, fontSize: 13, color: '#68778d', textAlign: 'center' },
  retry: { marginTop: 18, paddingHorizontal: 18, paddingVertical: 12, borderRadius: 10, backgroundColor: '#1769aa' },
  retryText: { color: '#fff', fontWeight: '800' },
});
