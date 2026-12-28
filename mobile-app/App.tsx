import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator, Alert, KeyboardAvoidingView, Modal, Platform, Pressable,
  ScrollView, StatusBar, StyleSheet, Text, TextInput, View,
} from 'react-native';
import { supabase } from './src/lib/supabase';
import { loadAppContext } from './src/auth/loadAppContext';
import type { AppRole, AppSessionContext } from './src/types';

type NavItem = { id: string; label: string; icon: string; roles: AppRole[]; permission?: string; feature?: 'finance' | 'inventory' };
const NAV: NavItem[] = [
  { id: 'dashboard', label: 'Dashboard', icon: '⌂', roles: ['owner','admin','intake','field'] },
  { id: 'owner', label: 'ISP & Subscription', icon: '◈', roles: ['owner'] },
  { id: 'plans', label: 'Plans & Packages', icon: '▦', roles: ['owner'] },
  { id: 'auditLogs', label: 'Update Logs', icon: '◷', roles: ['owner','admin'] },
  { id: 'customers', label: 'Customers', icon: '♙', roles: ['admin','intake'], permission: 'customers.view' },
  { id: 'tickets', label: 'Tickets', icon: '▤', roles: ['admin','intake','field'], permission: 'tickets.view' },
  { id: 'completion', label: 'Completion Reports', icon: '✓', roles: ['admin','intake'] },
  { id: 'intake', label: 'Intake Desk', icon: '＋', roles: ['admin','intake'] },
  { id: 'field', label: 'Field Jobs', icon: '⌖', roles: ['field'] },
  { id: 'inventory', label: 'Inventory', icon: '▣', roles: ['admin','intake'], permission: 'inventory.view', feature: 'inventory' },
  { id: 'members', label: 'Users & Permissions', icon: '♧', roles: ['admin'] },
  { id: 'finance', label: 'Finance', icon: '＄', roles: ['admin','intake'], permission: 'finance.view', feature: 'finance' },
  { id: 'reports', label: 'Credits & Reports', icon: '▤', roles: ['admin'] },
  { id: 'internetPackages', label: 'Internet Packages', icon: '◉', roles: ['admin'] },
  { id: 'billingSettings', label: 'Billing Rules', icon: '⚙', roles: ['admin'] },
];

const preferred: Record<AppRole, string[]> = {
  owner: ['dashboard','owner','plans','auditLogs'],
  admin: ['dashboard','customers','tickets','finance'],
  intake: ['dashboard','intake','tickets','inventory'],
  field: ['dashboard','field','tickets'],
};

function allowedFor(context: AppSessionContext): NavItem[] {
  return NAV.filter((item) => {
    if (!item.roles.includes(context.role)) return false;
    if (item.feature === 'finance' && !context.financeEnabled && context.role !== 'owner') {
      if (!(context.role === 'intake' && context.permissions['service_invoices.manage'] === true)) return false;
    }
    if (item.feature === 'inventory' && !context.inventoryEnabled && context.role !== 'owner') return false;
    if (context.role === 'admin' || context.role === 'owner') return true;
    if (item.id === 'completion') return context.permissions['tickets.approve'] === true || context.permissions['tickets.rework'] === true;
    if (item.id === 'finance') return context.permissions['finance.view'] === true || context.permissions['service_invoices.manage'] === true;
    if (item.permission && context.permissions[item.permission] !== true) return false;
    return true;
  });
}

function labelFor(id: string): string {
  return NAV.find((item) => item.id === id)?.label || id;
}

export default function App() {
  const [sessionContext, setSessionContext] = useState<AppSessionContext | null>(null);
  const [loading, setLoading] = useState(true);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [activePage, setActivePage] = useState('dashboard');
  const [moreOpen, setMoreOpen] = useState(false);

  async function refreshContext(user: { id: string; email?: string }) {
    const context = await loadAppContext(user);
    setSessionContext(context);
    setActivePage('dashboard');
    setError('');
  }

  useEffect(() => {
    let mounted = true;
    supabase.auth.getSession().then(async ({ data, error: sessionError }) => {
      if (sessionError) throw sessionError;
      if (data.session?.user && mounted) await refreshContext(data.session.user);
    }).catch((e) => { if (mounted) setError(e instanceof Error ? e.message : String(e)); })
      .finally(() => { if (mounted) setLoading(false); });

    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!mounted) return;
      if (!session?.user) {
        setSessionContext(null);
        setActivePage('dashboard');
      } else {
        setTimeout(() => {
          if (mounted) refreshContext(session.user).catch((e) => setError(e instanceof Error ? e.message : String(e)));
        }, 0);
      }
    });
    return () => { mounted = false; listener.subscription.unsubscribe(); };
  }, []);

  const allowed = useMemo(() => sessionContext ? allowedFor(sessionContext) : [], [sessionContext]);
  const selected = allowed.find((item) => item.id === activePage) || allowed[0];
  const primaryIds = sessionContext ? preferred[sessionContext.role].filter((id) => allowed.some((item) => item.id === id)).slice(0,4) : [];
  const extraItems = allowed.filter((item) => !primaryIds.includes(item.id));

  async function signIn() {
    if (!email.trim() || !password) { setError('Email နှင့် Password ဖြည့်ပါ။'); return; }
    setBusy(true); setError('');
    try {
      const { error: signInError } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
      if (signInError) throw signInError;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally { setBusy(false); }
  }

  async function signOut() {
    Alert.alert('Logout', 'အကောင့်မှ ထွက်မလား။', [
      { text: 'မထွက်သေးပါ', style: 'cancel' },
      { text: 'Logout', style: 'destructive', onPress: async () => {
        const { error: signOutError } = await supabase.auth.signOut();
        if (signOutError) setError(signOutError.message);
      }},
    ]);
  }

  if (loading) return <View style={styles.center}><StatusBar barStyle="dark-content" /><ActivityIndicator size="large" color="#1769aa" /><Text style={styles.muted}>UR ISP ကို ဖွင့်နေပါတယ်...</Text></View>;

  if (!sessionContext) {
    return <KeyboardAvoidingView style={styles.loginPage} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <StatusBar barStyle="dark-content" backgroundColor="#f3f6fb" />
      <View style={styles.loginCard}>
        <View style={styles.logoMark}><Text style={styles.logoText}>UR</Text></View>
        <Text style={styles.brand}>UR-ISP PORTAL</Text>
        <Text style={styles.subtitle}>ISP Operations & Customer Support</Text>
        {!!error && <Text style={styles.error}>{error}</Text>}
        <Text style={styles.fieldLabel}>Email</Text>
        <TextInput value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" autoComplete="username" style={styles.input} placeholder="name@example.com" />
        <Text style={styles.fieldLabel}>Password</Text>
        <TextInput value={password} onChangeText={setPassword} secureTextEntry autoComplete="current-password" style={styles.input} placeholder="Password" />
        <Pressable style={[styles.primaryButton, busy && styles.disabled]} onPress={signIn} disabled={busy}>
          {busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.primaryButtonText}>Sign in</Text>}
        </Pressable>
        <Text style={styles.loginHint}>Owner / ISP Admin / Intake / Field အကောင့်ဖြင့် ဝင်ပါ။</Text>
      </View>
    </KeyboardAvoidingView>;
  }

  return <View style={styles.app}>
    <StatusBar barStyle="light-content" backgroundColor={sessionContext.role === 'owner' ? '#873b0c' : '#123b78'} />
    <View style={[styles.header, sessionContext.role === 'owner' && styles.ownerHeader]}>
      <View><Text style={styles.headerBrand}>UR-ISP</Text><Text style={styles.headerSub}>{sessionContext.ispName}</Text></View>
      <Pressable onPress={signOut} style={styles.logout}><Text style={styles.logoutText}>Logout</Text></Pressable>
    </View>
    <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
      <Text style={styles.eyebrow}>{sessionContext.role.toUpperCase()} WORKSPACE</Text>
      <Text style={styles.pageTitle}>{selected?.label || 'Dashboard'}</Text>
      {activePage === 'dashboard' ? <>
        <View style={styles.welcomeCard}>
          <Text style={styles.welcomeTitle}>မင်္ဂလာပါ၊ {sessionContext.displayName}</Text>
          <Text style={styles.welcomeCopy}>{sessionContext.role === 'owner' ? 'Platform တစ်ခုလုံးကို စီမံခန့်ခွဲနိုင်ပါသည်။' : sessionContext.ispName + ' ISP Workspace'}</Text>
          <View style={styles.metaRow}><Text style={styles.metaLabel}>Role</Text><Text style={styles.metaValue}>{sessionContext.role.toUpperCase()}</Text></View>
          {!!sessionContext.planCode && <View style={styles.metaRow}><Text style={styles.metaLabel}>Plan</Text><Text style={styles.metaValue}>{sessionContext.planCode}</Text></View>}
          {!!sessionContext.subscriptionStatus && <View style={styles.metaRow}><Text style={styles.metaLabel}>Subscription</Text><Text style={styles.metaValue}>{sessionContext.subscriptionStatus}</Text></View>}
        </View>
        <Text style={styles.sectionTitle}>Quick Access</Text>
        <View style={styles.quickGrid}>
          {primaryIds.filter((id) => id !== 'dashboard').map((id) => <Pressable key={id} style={styles.quickCard} onPress={() => setActivePage(id)}>
            <Text style={styles.quickIcon}>{NAV.find((item) => item.id === id)?.icon}</Text><Text style={styles.quickLabel}>{labelFor(id)}</Text>
          </Pressable>)}
        </View>
        <Text style={styles.notice}>Mobile App အခြေခံတည်ဆောက်မှု ပြီးပါပြီ။ Module များကို မူလ Portal ရဲ့ လုပ်ဆောင်ချက်၊ RLS နှင့် Permission များအတိုင်း အဆင့်လိုက် Native UI သို့ ပြောင်းရွှေ့နေပါမယ်။</Text>
      </> : <View style={styles.moduleCard}>
        <Text style={styles.moduleIcon}>{selected?.icon || '◈'}</Text>
        <Text style={styles.moduleTitle}>{selected?.label || 'Module'}</Text>
        <Text style={styles.moduleCopy}>ဒီ Module ကို Native Mobile UI ဖြင့် ပြောင်းရွှေ့တည်ဆောက်နေဆဲဖြစ်ပါတယ်။ မူလ Web Portal ၏ Database နှင့် Permission စည်းမျဉ်းများကို မပြောင်းလဲဘဲ အဆင့်လိုက် ထည့်သွင်းပါမယ်။</Text>
        <Text style={styles.moduleMeta}>Signed in as {sessionContext.email}</Text>
      </View>}
    </ScrollView>
    <View style={styles.bottomNav}>
      {primaryIds.map((id) => {
        const item = NAV.find((entry) => entry.id === id)!;
        const active = activePage === id;
        return <Pressable key={id} style={styles.navItem} onPress={() => { setActivePage(id); setMoreOpen(false); }}>
          <Text style={[styles.navIcon, active && styles.navActive]}>{item.icon}</Text>
          <Text numberOfLines={1} style={[styles.navLabel, active && styles.navActive]}>{item.label}</Text>
        </Pressable>;
      })}
      <Pressable style={styles.navItem} onPress={() => setMoreOpen(true)}>
        <Text style={styles.navIcon}>☷</Text><Text style={styles.navLabel}>More</Text>
      </Pressable>
    </View>
    <Modal visible={moreOpen} transparent animationType="slide" onRequestClose={() => setMoreOpen(false)}>
      <Pressable style={styles.modalBackdrop} onPress={() => setMoreOpen(false)}>
        <Pressable style={styles.moreSheet} onPress={() => undefined}>
          <View style={styles.sheetHandle} /><Text style={styles.sheetTitle}>More Menu</Text>
          {extraItems.map((item) => <Pressable key={item.id} style={styles.moreRow} onPress={() => { setActivePage(item.id); setMoreOpen(false); }}>
            <Text style={styles.moreIcon}>{item.icon}</Text><Text style={styles.moreLabel}>{item.label}</Text><Text style={styles.moreChevron}>›</Text>
          </Pressable>)}
        </Pressable>
      </Pressable>
    </Modal>
  </View>;
}

const styles = StyleSheet.create({
  center:{flex:1,alignItems:'center',justifyContent:'center',gap:12,backgroundColor:'#f3f6fb'},
  muted:{color:'#718096',fontSize:14},
  loginPage:{flex:1,justifyContent:'center',padding:22,backgroundColor:'#f3f6fb'},
  loginCard:{backgroundColor:'#fff',borderRadius:24,padding:24,borderWidth:1,borderColor:'#e4eaf2',shadowColor:'#10253f',shadowOpacity:0.08,shadowRadius:20,elevation:4},
  logoMark:{width:66,height:66,borderRadius:20,backgroundColor:'#123b78',alignItems:'center',justifyContent:'center',alignSelf:'center',marginBottom:14},
  logoText:{fontSize:24,fontWeight:'900',color:'#fff'},
  brand:{fontSize:21,fontWeight:'900',color:'#14243a',textAlign:'center',letterSpacing:1},
  subtitle:{fontSize:12,color:'#718096',textAlign:'center',marginTop:4,marginBottom:22},
  error:{color:'#b42332',backgroundColor:'#fff0f1',padding:11,borderRadius:10,marginBottom:12,overflow:'hidden'},
  fieldLabel:{fontSize:13,fontWeight:'700',color:'#27364b',marginBottom:6,marginTop:12},
  input:{height:48,borderWidth:1,borderColor:'#dce3ed',borderRadius:12,paddingHorizontal:13,color:'#17243a',backgroundColor:'#fff'},
  primaryButton:{height:50,borderRadius:12,backgroundColor:'#1769aa',alignItems:'center',justifyContent:'center',marginTop:20},
  disabled:{opacity:0.6},
  primaryButtonText:{color:'#fff',fontWeight:'800',fontSize:15},
  loginHint:{fontSize:11,color:'#78859a',textAlign:'center',marginTop:16},
  app:{flex:1,backgroundColor:'#f3f6fb'},
  header:{height:66,paddingHorizontal:18,backgroundColor:'#123b78',flexDirection:'row',alignItems:'center',justifyContent:'space-between'},
  ownerHeader:{backgroundColor:'#873b0c'},
  headerBrand:{color:'#fff',fontSize:19,fontWeight:'900',letterSpacing:0.6},
  headerSub:{color:'#d9e8fb',fontSize:11,marginTop:2},
  logout:{paddingVertical:8,paddingHorizontal:12,borderRadius:10,backgroundColor:'#ffffff20'},
  logoutText:{color:'#fff',fontWeight:'700',fontSize:12},
  content:{padding:18,paddingBottom:34},
  eyebrow:{fontSize:10,letterSpacing:1.2,color:'#74839a',fontWeight:'800',marginBottom:5},
  pageTitle:{fontSize:25,fontWeight:'900',color:'#17243a',marginBottom:18},
  welcomeCard:{backgroundColor:'#fff',borderRadius:18,padding:18,borderWidth:1,borderColor:'#e4eaf2',marginBottom:20},
  welcomeTitle:{fontSize:18,fontWeight:'800',color:'#17243a',marginBottom:6},
  welcomeCopy:{fontSize:13,color:'#68778d',marginBottom:16},
  metaRow:{borderTopWidth:1,borderTopColor:'#edf0f5',paddingVertical:10,flexDirection:'row',justifyContent:'space-between'},
  metaLabel:{fontSize:12,color:'#718096'},metaValue:{fontSize:12,color:'#26364c',fontWeight:'800'},
  sectionTitle:{fontSize:16,fontWeight:'800',color:'#17243a',marginBottom:10},
  quickGrid:{flexDirection:'row',flexWrap:'wrap',gap:10},
  quickCard:{width:'48%',minHeight:90,backgroundColor:'#fff',borderWidth:1,borderColor:'#e4eaf2',borderRadius:15,padding:14,justifyContent:'center'},
  quickIcon:{fontSize:23,color:'#1769aa',marginBottom:7},quickLabel:{fontSize:12,fontWeight:'800',color:'#26364c'},
  notice:{marginTop:18,padding:14,backgroundColor:'#e8f2fb',borderRadius:14,color:'#315b80',fontSize:12,lineHeight:19},
  moduleCard:{backgroundColor:'#fff',borderRadius:18,padding:20,borderWidth:1,borderColor:'#e4eaf2',alignItems:'center'},
  moduleIcon:{fontSize:34,color:'#1769aa',marginBottom:10},moduleTitle:{fontSize:17,fontWeight:'800',color:'#17243a',marginBottom:8},
  moduleCopy:{fontSize:13,color:'#68778d',lineHeight:20,textAlign:'center'},moduleMeta:{fontSize:11,color:'#8a96a8',marginTop:16},
  bottomNav:{minHeight:68,paddingTop:8,paddingBottom:Platform.OS==='ios'?20:8,backgroundColor:'#fff',borderTopWidth:1,borderTopColor:'#e5eaf1',flexDirection:'row',alignItems:'center',justifyContent:'space-around'},
  navItem:{flex:1,alignItems:'center',justifyContent:'center',gap:3,paddingHorizontal:2},
  navIcon:{fontSize:21,color:'#8995a7'},navLabel:{fontSize:9,color:'#748196',fontWeight:'700'},navActive:{color:'#1769aa'},
  modalBackdrop:{flex:1,justifyContent:'flex-end',backgroundColor:'#0006'},
  moreSheet:{backgroundColor:'#fff',borderTopLeftRadius:24,borderTopRightRadius:24,paddingHorizontal:20,paddingTop:12,paddingBottom:30},
  sheetHandle:{width:42,height:5,borderRadius:4,backgroundColor:'#d8dee8',alignSelf:'center',marginBottom:14},
  sheetTitle:{fontSize:18,fontWeight:'900',color:'#17243a',marginBottom:10},
  moreRow:{minHeight:48,flexDirection:'row',alignItems:'center',borderBottomWidth:1,borderBottomColor:'#edf0f5',gap:12},
  moreIcon:{fontSize:18,color:'#1769aa',width:28},moreLabel:{fontSize:14,color:'#26364c',fontWeight:'700',flex:1},moreChevron:{fontSize:24,color:'#9aa5b4'},
});
