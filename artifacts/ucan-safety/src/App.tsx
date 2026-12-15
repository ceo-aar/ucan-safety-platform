import { createContext, useContext, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle, ArrowDownRight, ArrowLeft, ArrowRight, BadgeCheck, Camera, Check, Download,
  CheckCircle2, ChevronDown, ChevronRight, CircleHelp, Clock3, FileCheck2, FileText,
  Fingerprint, Globe2, Image as ImageIcon, Info, LayoutDashboard, ListFilter, LoaderCircle,
  LogOut, MapPin, Menu, Mic, Plus, Radio, RefreshCw, Search, Shield, ShieldCheck, Users, UserCog,
  SlidersHorizontal, Sparkles, UserRound, Video, X, Send,
} from "lucide-react";
import {
  getGetAdminDashboardQueryKey, getGetIntegrationStatusQueryKey, getGetProfileQueryKey,
  getGetReportQueryKey, getGetReportTimelineQueryKey, getListAdminReportsQueryKey,
  getListReportsQueryKey, getListAdminUsersQueryKey, useListAdminUsers, useUpdateAdminUserRole,
  useAnalyzeEvidence, useCompleteEvidenceUpload, useCreateEvidenceUpload,
  useCreateReport, useDeleteEvidence, useGetAdminDashboard, useGetIntegrationStatus,
  useGetProfile, useGetReport, useGetReportTimeline, useListAdminReports, useListReports,
  useSubmitReport, useUpdateProfile, useUpdateReportStatus,
} from "@workspace/api-client-react";
import type {
  AdminUser, AnalysisResult, Evidence, Report, ReportStatus, TimelineEvent,
} from "@workspace/api-client-react";
import { Link, Redirect, Route, Router as WouterRouter, Switch, useLocation, useRoute } from "wouter";

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: 1, staleTime: 12_000 } } });
const basePath = import.meta.env.BASE_URL.replace(/\/$/, "");
type TelegramAppUser = {
  id: string;
  telegramId: string;
  fullName: string;
  phone: string | null;
  role: "CONSUMER" | "REVIEWER" | "ADMIN" | "SUPER_ADMIN";
};
type TelegramSessionPayload = { user: TelegramAppUser };
type TelegramAuthContextValue = {
  user: TelegramAppUser | null;
  botUrl: string | null;
  error: string | null;
  isLoaded: boolean;
  signOut: () => Promise<void>;
};
const TelegramAuthContext = createContext<TelegramAuthContextValue | null>(null);

function useTelegramAuth() {
  const context = useContext(TelegramAuthContext);
  if (!context) throw new Error("TelegramAuthProvider is missing");
  return context;
}

function TelegramAuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<TelegramAppUser | null>(null);
  const [botUrl, setBotUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isLoaded, setIsLoaded] = useState(false);

  useEffect(() => {
    let active = true;
    const webApp = window.Telegram?.WebApp;
    webApp?.ready();
    webApp?.expand();

    const load = async () => {
      try {
        const configResponse = await fetch(`${basePath}/api/telegram/config`, { credentials: "same-origin" });
        if (configResponse.ok) {
          const config = await configResponse.json() as { botUrl?: string | null };
          if (active) setBotUrl(config.botUrl ?? null);
        }

        if (webApp?.initData) {
          const response = await fetch(`${basePath}/api/telegram/auth`, {
            method: "POST",
            credentials: "same-origin",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ initData: webApp.initData }),
          });
          if (!response.ok) {
            throw new Error("Telegram orqali kirish tasdiqlanmadi. Avval botda telefon va ismni yuboring.");
          }
          const session = await response.json() as TelegramSessionPayload;
          if (active) setUser(session.user);
        } else {
          const response = await fetch(`${basePath}/api/telegram/session`, { credentials: "same-origin" });
          if (response.ok) {
            const session = await response.json() as TelegramSessionPayload;
            if (active) setUser(session.user);
          } else if (response.status !== 401) {
            throw new Error("Kirish holatini tekshirib bo‘lmadi.");
          }
        }
      } catch (cause) {
        if (active) {
          setError(cause instanceof Error ? cause.message : "Telegram orqali kirish amalga oshmadi.");
        }
      } finally {
        if (active) setIsLoaded(true);
      }
    };
    void load();
    return () => { active = false; };
  }, []);

  const signOut = async () => {
    await fetch(`${basePath}/api/telegram/logout`, {
      method: "POST",
      credentials: "same-origin",
    });
    queryClient.clear();
    setUser(null);
  };

  return <TelegramAuthContext.Provider value={{ user, botUrl, error, isLoaded, signOut }}>
    {children}
  </TelegramAuthContext.Provider>;
}

const statusLabels: Record<string, string> = {
  Yangi: "Yangi", "Ko'rib chiqilmoqda": "Ko‘rib chiqilmoqda",
  "Qo'shimcha ma'lumot kerak": "Qo‘shimcha ma’lumot kerak",
  "Hal etildi": "Hal etildi", "Rad etildi": "Rad etildi",
};
const statuses: ReportStatus[] = ["Yangi", "Ko'rib chiqilmoqda", "Qo'shimcha ma'lumot kerak", "Hal etildi", "Rad etildi"];
const statusClass = (status: string) => {
  if (status === "Hal etildi") return "status status-green";
  if (status === "Rad etildi") return "status status-red";
  if (status.includes("ma'lumot")) return "status status-amber";
  if (status === "Ko'rib chiqilmoqda") return "status status-blue";
  return "status status-neutral";
};
const fmtDate = (date?: string) => date ? new Intl.DateTimeFormat("uz-UZ", { dateStyle: "medium", timeStyle: "short" }).format(new Date(date)) : "—";
const storageKey = "ucan-draft";
type CapturedEvidence = Evidence & { localUrl?: string };
type DraftState = { evidenceIds: string[]; evidence: CapturedEvidence[]; analysis?: AnalysisResult };
const readDraft = (): DraftState => {
  try { return JSON.parse(sessionStorage.getItem(storageKey) || '{"evidenceIds":[],"evidence":[]}'); } catch { return { evidenceIds: [], evidence: [] }; }
};

function Brand({ inverse = false }: { inverse?: boolean }) {
  return <Link href="/" className={`brand-lockup ${inverse ? "brand-inverse" : ""}`} data-testid="link-brand">
    <img src="/ucan-logo.png" alt="U•CAN" className="brand-logo" />
  </Link>;
}

function Button({ children, variant = "primary", className = "", ...props }: {
  children: ReactNode; variant?: "primary" | "outline" | "quiet" | "danger" | "green"; className?: string;
} & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button className={`button button-${variant} ${className}`} {...props}>{children}</button>;
}

function LoadState({ label = "Ma’lumot yuklanmoqda" }: { label?: string }) {
  return <div className="load-state" role="status" data-testid="state-loading">
    <div className="skeleton skeleton-title"></div><div className="skeleton skeleton-line"></div><div className="skeleton skeleton-line short"></div>
    <span>{label}</span>
  </div>;
}
function ErrorState({ retry, message = "Ma’lumotni yuklab bo‘lmadi." }: { retry: () => void; message?: string }) {
  return <div className="state-panel error-panel" role="alert" data-testid="state-error">
    <span className="state-icon danger-icon"><AlertCircle size={21} /></span><div><b>{message}</b><p>Ulanishni tekshirib, qayta urinib ko‘ring.</p></div>
    <Button variant="outline" onClick={retry} data-testid="button-retry"><RefreshCw size={15} /> Qayta urinish</Button>
  </div>;
}

function Header({ admin = false }: { admin?: boolean }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const { user, signOut } = useTelegramAuth();
  const [, navigate] = useLocation();
  const handleSignOut = async () => {
    await signOut();
    navigate("/");
  };
  const links = admin ? [
    { href: "/admin", label: "Umumiy ko‘rinish", icon: LayoutDashboard },
    { href: "/admin/reports", label: "Murojaatlar", icon: FileText },
    ...(user?.role === "SUPER_ADMIN" ? [{ href: "/admin/users", label: "Foydalanuvchilar", icon: Users }] : []),
  ] : [
    { href: "/", label: "Bosh sahifa", icon: LayoutDashboard },
    { href: "/reports", label: "Murojaatlarim", icon: FileText },
    { href: "/profile", label: "Profil", icon: UserRound },
  ];
  return <header className="topbar">
    <div className="topbar-inner">
      <div className="brand-area"><Brand /><span className="service-label">{admin ? "Mutaxassislar paneli" : "Mahsulot xavfsizligi"}</span></div>
      <nav className={`main-nav ${menuOpen ? "nav-open" : ""}`} aria-label="Asosiy navigatsiya">
        {links.map(({ href, label, icon: Icon }) => <Link key={href} href={href} className="nav-link" onClick={() => setMenuOpen(false)} data-testid={`link-nav-${href.replaceAll("/", "-") || "home"}`}><Icon size={16} />{label}</Link>)}
        {admin && <Link href="/" className="nav-link" data-testid="link-consumer-view"><Shield size={16} /> Fuqarolar ko‘rinishi</Link>}
        {user && <button className="nav-link mobile-logout" onClick={() => void handleSignOut()} data-testid="button-signout"><LogOut size={16} /> Chiqish</button>}
      </nav>
      <div className="topbar-actions">
        {!admin && user && ["REVIEWER", "ADMIN", "SUPER_ADMIN"].includes(user.role) && <Link href="/admin" className="admin-entry" data-testid="link-admin-entry">Admin</Link>}
        {user ? <button className="account-chip" onClick={() => navigate(admin ? "/admin" : "/profile")} data-testid="button-account">
          <span className="avatar">{user.fullName.slice(0, 1).toUpperCase() || "U"}</span>
          <span className="account-name">{user.fullName || "Hisobim"}</span>
        </button> : <Link href="/sign-in" className="signin-link" data-testid="link-signin">Telegramda kirish <ArrowRight size={15} /></Link>}
        {user && <button className="icon-button desktop-logout" aria-label="Chiqish" onClick={() => void handleSignOut()} data-testid="button-signout-desktop"><LogOut size={17} /></button>}
        <button className="icon-button menu-button" aria-label="Menyuni ochish" onClick={() => setMenuOpen(!menuOpen)} data-testid="button-mobile-menu"><Menu size={19} /></button>
      </div>
    </div>
  </header>;
}
function Shell({ children, admin = false }: { children: ReactNode; admin?: boolean }) {
  const [location] = useLocation();
  const flowShell = location === "/camera" || location === "/report/new" || location.startsWith("/reports/");
  const showBottomNav = !admin && ["/", "/reports", "/profile"].includes(location);
  return <div className={`app-shell ${admin ? "admin-shell" : "consumer-shell"} ${flowShell ? "flow-shell" : ""}`}><Header admin={admin} /><main>{children}</main>{showBottomNav && <BottomNav location={location} />}<footer className="site-footer"><Brand /><span>Mahsulot xavfsizligi haqida xabar bering. Jarayonni U•CAN’da kuzating.</span><span className="footer-mark">O‘zbekiston uchun</span></footer></div>;
}
function BottomNav({ location }: { location: string }) {
  const items = [
    { href: "/", label: "Bosh sahifa", icon: LayoutDashboard },
    { href: "/camera", label: "Kamera", icon: Camera },
    { href: "/profile", label: "Profil", icon: UserRound },
  ];
  return <nav className="mobile-bottom-nav" aria-label="Asosiy navigatsiya">
    {items.map(({ href, label, icon: Icon }) => <Link href={href} key={href} className={`bottom-nav-item ${location === href ? "is-active" : ""}`} aria-current={location === href ? "page" : undefined} data-testid={`bottom-nav-${href.replace("/", "") || "home"}`}><Icon size={21} strokeWidth={2.1} /><span>{label}</span></Link>)}
  </nav>;
}
function PageTitle({ eyebrow, title, description, action }: { eyebrow?: string; title: string; description?: string; action?: ReactNode }) {
  return <div className="page-heading">
    <div>{eyebrow && <div className="eyebrow">{eyebrow}</div>}<h1>{title}</h1>{description && <p>{description}</p>}</div>{action}
  </div>;
}
function SignedInOnly({ children }: { children: ReactNode }) {
  const { user, isLoaded } = useTelegramAuth();
  if (!isLoaded) return <LoadState label="Telegram hisobi tekshirilmoqda" />;
  return user ? <>{children}</> : <SignInRedirect />;
}
function StaffOnly({ children }: { children: ReactNode }) {
  const { user, isLoaded } = useTelegramAuth();
  if (!isLoaded) return <LoadState label="Xodim vakolati tekshirilmoqda" />;
  if (!user) return <SignInRedirect />;
  return ["REVIEWER", "ADMIN", "SUPER_ADMIN"].includes(user.role) ? <>{children}</> : <Redirect to="/" />;
}
function SignInRedirect() { return <Redirect to="/sign-in" />; }

function HomePage() {
  const { user } = useTelegramAuth();
  const isSignedIn = Boolean(user);
  const reports = useListReports({ page: 1, pageSize: 4 }, { query: { enabled: !!isSignedIn, queryKey: getListReportsQueryKey({ page: 1, pageSize: 4 }) } });
  const recent = reports.data?.items ?? [];
  return <Shell>
    <section className="hero-wrap">
      <div className="hero-main page-enter">
        <div className="hero-copy">
          <div className="trust-kicker"><span className="pulse-dot"></span><ShieldCheck size={16} /> Fuqaro ishtirokidagi xavfsizlik xizmati</div>
          <h1>Xavfsizligingiz —<br /><em>bizning ustuvorligimiz</em></h1>
          <p className="hero-lead">Mahsulotni jonli oling — u dalil sifatida saqlanadi.</p>
          <div className="hero-actions">
            {isSignedIn ? <>
              <Link href="/camera?mode=photo" className="button button-light capture-home-action" data-testid="link-start-report"><Camera size={18} /> Rasmga olish</Link>
              <Link href="/camera?mode=video" className="button button-primary capture-home-action" data-testid="link-start-video"><Video size={18} /> Videoga olish</Link>
            </> : <Link href="/sign-in" className="button button-primary" data-testid="link-create-account">Telegramda boshlash <ArrowRight size={16} /></Link>}
          </div>
          <div className="hero-assurance"><span><Fingerprint size={16} /> Dalil yaxlitligi tekshiriladi</span><span><Radio size={16} /> Holat real vaqtda yangilanadi</span></div>
        </div>
        <div className="hero-visual" aria-label="U•CAN mahsulot xavfsizligi jarayoni">
          <div className="visual-orbit orbit-one"></div><div className="visual-orbit orbit-two"></div>
          <div className="visual-card visual-main-card">
            <div className="visual-card-top"><div className="tiny-brand">U•CAN / TAHLIL</div><span className="live-tag"><span></span> LIVE</span></div>
            <div className="visual-product"><div className="package-art"><div className="package-cap"></div><div className="package-body"><span>FRESH<br />DAIRY</span><i>100%</i></div></div><div className="scan-frame"><span></span><span></span><span></span><span></span></div></div>
            <div className="visual-finding"><span className="finding-symbol"><Sparkles size={18} /></span><div><b>Dastlabki tahlil</b><small>Yorliq ma’lumoti tekshirilmoqda</small></div><span className="finding-arrow"><ArrowDownRight size={16} /></span></div>
          </div>
          <div className="floating-note note-top"><span className="note-icon green-note"><Check size={14} /></span><div><b>Dalil saqlandi</b><small>SHA-256 tasdiqlandi</small></div></div>
          <div className="floating-note note-bottom"><span className="note-icon blue-note"><Clock3 size={15} /></span><div><b>Jarayon ochiq</b><small>Har bir bosqich ko‘rinadi</small></div></div>
          <div className="visual-caption"><span>01 — DALIL</span><span>Yaxlitlik bilan saqlanadi</span></div>
        </div>
      </div>
    </section>
    <section className="home-content">
      {isSignedIn && <section className="welcome-strip" data-testid="text-welcome"><div><span className="eyebrow">XUSH KELIBSIZ{user?.fullName ? `, ${user.fullName.toUpperCase()}` : ""}</span><h2>Bugun nimani xabar qilamiz?</h2></div><Link href="/camera" className="button button-green" data-testid="link-new-report"><Plus size={17} /> Yangi murojaat</Link></section>}
      <section className="how-section">
        <div className="section-intro"><span className="eyebrow">QANDAY ISHLAYDI</span><h2>Yaxshi dalil — aniq jarayon.</h2><p>U•CAN murojaatingizni tashqi idoraga yuborilgan deb da’vo qilmaydi. Biz murojaatni qabul qilamiz va ko‘rib chiqish holatini o‘z tizimimizda ko‘rsatamiz.</p></div>
        <div className="steps-grid">
          <article className="step-card"><div className="step-count">01</div><div className="step-icon"><Camera size={21} /></div><h3>Jonli dalil oling</h3><p>Mahsulot yoki yorliqni kamera bilan suratga oling. Fayl qurilmangizdan tanlanmaydi.</p><span className="step-rule"></span></article>
          <article className="step-card"><div className="step-count">02</div><div className="step-icon"><Sparkles size={21} /></div><h3>AI topilmalarini tekshiring</h3><p>Dastlabki tahlil sizga yordam beradi. Kategoriya va aniqlangan belgilarni to‘g‘rilashingiz mumkin.</p><span className="step-rule"></span></article>
          <article className="step-card"><div className="step-count">03</div><div className="step-icon"><FileCheck2 size={21} /></div><h3>Tasdiqlab yuboring</h3><p>Manzil va izohni kiriting, so‘ng murojaat U•CAN’da qabul qilinishini aniq tasdiqlang.</p><span className="step-rule"></span></article>
        </div>
      </section>
      {isSignedIn && <section className="recent-section"><div className="section-bar"><div><span className="eyebrow">SIZNING FAOLIYATINGIZ</span><h2>So‘nggi murojaatlar</h2></div><Link className="text-link" href="/reports" data-testid="link-all-reports">Barchasini ko‘rish <ArrowRight size={15} /></Link></div>
        {reports.isLoading ? <div className="report-skeletons"><div className="skeleton"></div><div className="skeleton"></div></div> : reports.isError ? <ErrorState retry={() => reports.refetch()} /> : recent.length ? <div className="recent-list">{recent.map(report => <ReportRow key={report.id} report={report} />)}</div> : <EmptyReports compact />}
      </section>}
      <section className="integrity-banner"><div className="integrity-icon"><Fingerprint size={25} /></div><div><span className="eyebrow">ISHONCHLI QAYD</span><h2>Dalilingiz o‘zgarmasligini tekshirish mumkin.</h2><p>Jonli olingan har bir faylning SHA-256 xeshi saqlanadi. Bu uning aynan yuklangan fayl ekanini ko‘rsatadi.</p></div><div className="integrity-stamp"><ShieldCheck size={20} /><span>YAXLITLIK<br />NAZORATI</span></div></section>
    </section>
  </Shell>;
}

function ReportRow({ report }: { report: Report }) {
  return <Link href={`/reports/${report.id}`} className="report-row" data-testid={`link-report-${report.id}`}>
    <div className="report-row-symbol"><FileText size={18} /></div><div className="report-row-main"><b>{report.productName || report.productCategory}</b><small>{report.reportId} <span className="row-dot"></span> {fmtDate(report.createdAt)}</small></div><span className={statusClass(report.status)}>{statusLabels[report.status] || report.status}</span><ChevronRight className="row-chevron" size={18} />
  </Link>;
}
function EmptyReports({ compact = false }: { compact?: boolean }) {
  return <div className={`empty-state ${compact ? "empty-compact" : ""}`} data-testid="state-empty-reports">
    <div className="empty-art"><div className="empty-page"><FileText size={25} /><span></span><span></span><span></span></div><div className="empty-spark">+</div></div>
    <h3>Hali murojaat yo‘q</h3><p>Mahsulot xavfsizligi bo‘yicha xabar yuborsangiz, shu yerda kuzatib borasiz.</p>
    {!compact && <Link href="/camera" className="button button-primary" data-testid="link-empty-create"><Camera size={16} /> Birinchi xabarni yuborish</Link>}
  </div>;
}
function Pagination({ page, pageSize, total, onChange }: {
  page: number; pageSize: number; total: number; onChange: (page: number) => void;
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages < 2) return null;
  return <nav className="pagination" aria-label="Sahifalar">
    <Button variant="outline" onClick={() => onChange(page - 1)} disabled={page <= 1} data-testid="button-page-previous"><ArrowLeft size={15} /> Oldingi</Button>
    <span>{page} / {pages}-sahifa</span>
    <Button variant="outline" onClick={() => onChange(page + 1)} disabled={page >= pages} data-testid="button-page-next">Keyingi <ArrowRight size={15} /></Button>
  </nav>;
}

function CapturePage() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const [cameraError, setCameraError] = useState("");
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraFacing, setCameraFacing] = useState<"environment" | "user">("environment");
  const [captureMode, setCaptureMode] = useState<"photo" | "video">(() => new URLSearchParams(window.location.search).get("mode") === "video" ? "video" : "photo");
  const [recording, setRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [busyLabel, setBusyLabel] = useState("");
  const [error, setError] = useState("");
  const [evidenceIds, setEvidenceIds] = useState<string[]>(readDraft().evidenceIds);
  const [previews, setPreviews] = useState<CapturedEvidence[]>(readDraft().evidence);
  const [analysis, setAnalysis] = useState<AnalysisResult | undefined>(readDraft().analysis);
  const createSession = useCreateEvidenceUpload();
  const completeUpload = useCompleteEvidenceUpload();
  const analyze = useAnalyzeEvidence();
  const deleteEvidence = useDeleteEvidence();
  const [, navigate] = useLocation();
  useEffect(() => {
    let active = true;
    setCameraError("");
    setCameraReady(false);
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError("Bu brauzer kamera funksiyasini qo‘llab-quvvatlamaydi.");
      return () => { active = false; };
    }
    navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: cameraFacing }, width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false,
    }).then(stream => {
      if (!active) { stream.getTracks().forEach(track => track.stop()); return; }
      streamRef.current?.getTracks().forEach(track => track.stop());
      streamRef.current = stream;
      if (videoRef.current) videoRef.current.srcObject = stream;
      setCameraReady(true);
    }).catch(() => setCameraError("Kameraga ruxsat berilmadi yoki kamera mavjud emas. Brauzer sozlamalarini tekshiring."));
    return () => {
      active = false;
      streamRef.current?.getTracks().forEach(track => track.stop());
    };
  }, [cameraFacing]);
  useEffect(() => {
    if (!recording) return;
    if (recordingSeconds >= 30) {
      recorderRef.current?.stop();
      setRecording(false);
      return;
    }
    const timer = window.setTimeout(() => setRecordingSeconds(seconds => seconds + 1), 1000);
    return () => window.clearTimeout(timer);
  }, [recording, recordingSeconds]);
  const getLocation = () => new Promise<{ latitude?: number; longitude?: number; accuracyMeters?: number }>(resolve => {
    if (!navigator.geolocation) return resolve({});
    navigator.geolocation.getCurrentPosition(position => resolve({ latitude: position.coords.latitude, longitude: position.coords.longitude, accuracyMeters: position.coords.accuracy }), () => resolve({}), { timeout: 5000, enableHighAccuracy: true });
  });
  async function saveBlob(blob: Blob, kind: "photo" | "video") {
    if (evidenceIds.length >= 10) {
      setError("Bitta murojaatga ko‘pi bilan 10 ta dalil qo‘shish mumkin.");
      return;
    }
    setError(""); setBusyLabel("Dalil yaxlitligi tayyorlanmoqda");
    try {
      const hashBuffer = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
      const sha256 = Array.from(new Uint8Array(hashBuffer)).map(x => x.toString(16).padStart(2, "0")).join("");
      const capturedAt = new Date().toISOString();
      const geo = await getLocation();
      const contentType = blob.type || (kind === "photo" ? "image/jpeg" : "video/webm");
      const suffix = contentType.split("/")[1]?.split(";")[0] || "bin";
      const session = await createSession.mutateAsync({ data: { name: `ucan-${Date.now()}.${suffix}`, size: blob.size, contentType: contentType as "image/jpeg" | "image/png" | "video/webm" | "video/mp4", kind, capturedAt, sha256, ...geo } });
      setBusyLabel("Shifrlangan ulanish orqali yuklanmoqda");
      const response = await fetch(session.uploadURL, { method: "PUT", headers: { "Content-Type": contentType }, body: blob });
      if (!response.ok) throw new Error("Dalilni saqlash imkoni bo‘lmadi.");
      const evidence = await completeUpload.mutateAsync({ data: { evidenceId: session.evidenceId } });
      const localUrl = URL.createObjectURL(blob);
      const list = [...previews, { ...evidence, localUrl }];
      const ids = [...evidenceIds, evidence.id];
      setPreviews(list); setEvidenceIds(ids);
      const draft = { evidenceIds: ids, evidence: list, analysis };
      sessionStorage.setItem(storageKey, JSON.stringify(draft));
      if (kind === "photo" && ids.length <= 10) {
        setBusyLabel("AI dastlabki tahlili bajarilmoqda");
        try {
          const result = await analyze.mutateAsync({ data: { evidenceIds: ids } });
          setAnalysis(result); sessionStorage.setItem(storageKey, JSON.stringify({ ...draft, analysis: result }));
        } catch { setAnalysis(undefined); }
      }
      setBusyLabel("");
    } catch (err) { setBusyLabel(""); setError(err instanceof Error ? err.message : "Dalil saqlanmadi. Qayta urinib ko‘ring."); }
  }
  async function capturePhoto() {
    const video = videoRef.current;
    if (!video || !cameraReady) return;
    const canvas = document.createElement("canvas"); canvas.width = video.videoWidth; canvas.height = video.videoHeight;
    canvas.getContext("2d")?.drawImage(video, 0, 0);
    canvas.toBlob(blob => { if (blob) void saveBlob(blob, "photo"); }, "image/jpeg", .92);
  }
  function toggleVideo() {
    if (!recording) {
      if (!streamRef.current) return;
      if (previews.length >= 10) {
        setError("Bitta murojaatga ko‘pi bilan 10 ta dalil qo‘shish mumkin.");
        return;
      }
      try {
        const chunks: BlobPart[] = [];
        const mimeType = MediaRecorder.isTypeSupported("video/webm;codecs=vp8")
          ? "video/webm;codecs=vp8"
          : MediaRecorder.isTypeSupported("video/webm")
            ? "video/webm"
            : undefined;
        const recorder = new MediaRecorder(streamRef.current, { ...(mimeType ? { mimeType } : {}), videoBitsPerSecond: 1_500_000 });
        recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
        recorder.onstop = () => { const blob = new Blob(chunks, { type: recorder.mimeType || "video/webm" }); void saveBlob(blob, "video"); };
        recorderRef.current = recorder;
        recorder.start(1000);
        setRecordingSeconds(0);
        setRecording(true);
      } catch { setError("Bu brauzerda video yozib bo‘lmadi."); }
    } else {
      recorderRef.current?.stop();
      setRecording(false);
    }
  }
  function removeEvidence(item: CapturedEvidence) {
    if (!window.confirm("Ushbu dalilni o‘chirmoqchimisiz?")) return;
    deleteEvidence.mutate({ id: item.id }, {
      onSuccess: () => {
        const ids = evidenceIds.filter(id => id !== item.id); const items = previews.filter(e => e.id !== item.id);
        setEvidenceIds(ids); setPreviews(items);
        const state = { evidenceIds: ids, evidence: items, analysis: undefined as AnalysisResult | undefined };
        setAnalysis(undefined); sessionStorage.setItem(storageKey, JSON.stringify(state));
      },
      onError: () => setError("Dalilni o‘chirib bo‘lmadi."),
    });
  }
  function continueFlow() {
    sessionStorage.setItem(storageKey, JSON.stringify({ evidenceIds, evidence: previews, analysis }));
    navigate("/report/new");
  }
  return <Shell><div className="content-width page-enter capture-page">
    <div className="backline"><Link href="/" className="back-link" data-testid="link-back-home"><ArrowLeft size={16} /> Orqaga</Link><span className="flow-step"><b>{previews.length}/10</b></span></div>
    <PageTitle eyebrow="YANGI MUROJAAT · 01" title="Mahsulot dalilini oling" description="Faqat shu sahifadagi jonli kamera orqali surat yoki video yozib olinadi. Galereyadan fayl tanlash mavjud emas." />
    <div className="capture-layout">
      <section className="camera-panel">
        <div className="camera-stage">
          <video ref={videoRef} autoPlay playsInline muted className={cameraReady ? "" : "video-hidden"} data-testid="camera-live-video" />
          {!cameraReady && <div className="camera-placeholder"><Camera size={32} /><b>{cameraError ? "Kamera ishga tushmadi" : "Kamera tayyorlanmoqda"}</b><span>{cameraError || "Brauzer kameraga ulanmoqda"}</span></div>}
          {cameraReady && <><div className="camera-grid"></div><div className="camera-frame"><i></i><i></i><i></i><i></i></div><div className="camera-topline"><span className="capture-live"><span></span> JONLI KAMERA</span><span className="camera-resolution">AUTO · HD</span></div></>}
          {recording && <div className="recording-badge"><span></span> YOZILMOQDA · 00:{String(recordingSeconds).padStart(2, "0")}</div>}
        </div>
        <div className="camera-controls">
          <div className="capture-tabs"><button className={captureMode === "photo" ? "active" : ""} onClick={() => setCaptureMode("photo")} disabled={recording} data-testid="button-mode-photo"><ImageIcon size={15} /> Surat</button><button className={captureMode === "video" ? "active" : ""} onClick={() => setCaptureMode("video")} disabled={recording} data-testid="button-mode-video"><Video size={15} /> Video</button></div>
          {captureMode === "photo" ? <button className="shutter" onClick={() => void capturePhoto()} disabled={!cameraReady || !!busyLabel} aria-label="Suratga olish" data-testid="button-capture-photo"><span></span></button> : <button className={`shutter ${recording ? "shutter-recording" : ""}`} onClick={toggleVideo} disabled={!cameraReady || !!busyLabel} aria-label={recording ? "Yozishni to‘xtatish" : "Video yozish"} data-testid="button-capture-video"><span></span></button>}
          <div className="capture-tip"><button className="icon-button" onClick={() => setCameraFacing(value => value === "environment" ? "user" : "environment")} disabled={!cameraReady || recording || !!busyLabel} aria-label="Old va orqa kamerani almashtirish" data-testid="button-switch-camera"><RefreshCw size={15} /></button><span>{previews.length}/10</span> dalil</div>
        </div>
        {busyLabel && <div className="upload-progress" role="status" data-testid="status-upload"><LoaderCircle className="spin" size={16} />{busyLabel}</div>}
        {cameraError && <p className="camera-error" data-testid="text-camera-error"><AlertCircle size={15} />{cameraError}</p>}
        {error && <p className="inline-error" role="alert" data-testid="text-capture-error"><AlertCircle size={15} />{error}</p>}
      </section>
      <aside className="capture-aside">
        <div className="aside-heading"><div><span className="eyebrow">DALILLAR</span><h2>Olingan tasvirlar</h2></div><span className="count-pill">{previews.length}</span></div>
        {!previews.length ? <div className="evidence-empty"><div className="evidence-empty-icon"><Camera size={22} /></div><b>Birinchi tasvirni oling</b><p>Mahsulot nomi, yorlig‘i yoki muammo ko‘rinadigan qilib tasvirga oling.</p></div> :
          <div className="evidence-list">{previews.map((item, index) => <div className="evidence-item" key={item.id} data-testid={`item-evidence-${item.id}`}>
            <div className="evidence-thumb">{item.localUrl && item.kind === "photo" ? <img src={item.localUrl} alt={`Dalil ${index + 1}`} /> : <span>{item.kind === "video" ? <Video size={18} /> : <ImageIcon size={18} />}</span>}</div>
            <div className="evidence-meta"><b>{item.kind === "video" ? "Video dalil" : "Surat dalil"} {String(index + 1).padStart(2, "0")}</b><small><Fingerprint size={12} /> SHA-256 saqlandi</small>{item.accuracyMeters !== null && item.accuracyMeters !== undefined && <small><MapPin size={11} /> GPS aniqligi ±{Math.round(item.accuracyMeters)} m</small>}</div>
            <button className="remove-evidence" onClick={() => removeEvidence(item)} disabled={deleteEvidence.isPending} aria-label="Dalilni o‘chirish" data-testid={`button-remove-evidence-${item.id}`}><X size={16} /></button>
          </div>)}</div>}
        {analysis && <div className="analysis-mini" data-testid="status-ai-analysis"><div className="analysis-mini-head"><Sparkles size={16} /><b>Dastlabki tahlil</b><span>{Math.round(analysis.confidence * 100)}%</span></div><p>{analysis.explanation}</p><small>AI xulosasi dastlabki; foydalanuvchi tuzatishi va mutaxassis ko‘rib chiqishi mumkin.</small></div>}
        {!analysis && previews.length > 0 && <div className="ai-unavailable" data-testid="status-ai-unavailable"><Info size={16} /><span>AI tahlili hozircha mavjud emas. Murojaatni o‘zingiz to‘ldirishingiz mumkin.</span></div>}
        <div className="capture-assurance"><ShieldCheck size={16} /><span>Dalil xeshi va olingan vaqt qayd qilinadi.</span></div>
         <Button className="full-button" onClick={continueFlow} disabled={previews.length === 0 || !!busyLabel} data-testid="button-continue-details">{analysis ? "Tahlilni ko‘rish" : "Davom etish"} <ArrowRight size={16} /></Button>
      </aside>
    </div>
  </div></Shell>;
}

const categoryOptions = ["Oziq-ovqat", "Dori vositalari", "Kosmetika", "Maishiy kimyo", "Bolalar mahsulotlari", "Elektr jihozlari", "Boshqa"];
const issueOptions = ["Yaroqlilik muddati o‘tgan", "Yorliqdagi ma’lumot noto‘g‘ri", "Qadoq shikastlangan", "Sifati yoki xavfsizligi shubhali", "Tarkibi ko‘rsatilmagan", "Boshqa holat"];
function ReportDraftPage() {
  const saved = readDraft();
  const [category, setCategory] = useState(saved.analysis?.productCategory || "");
  const [name, setName] = useState(saved.analysis?.productName || "");
  const [description, setDescription] = useState("");
  const [address, setAddress] = useState("");
  const [issues, setIssues] = useState<string[]>(saved.analysis?.detectedIssues || []);
  const [coords, setCoords] = useState<{ latitude?: number; longitude?: number; accuracyMeters?: number }>({});
  const [geoMessage, setGeoMessage] = useState("");
  const [agreed, setAgreed] = useState(false);
  const [error, setError] = useState("");
  const [created, setCreated] = useState<Report | null>(null);
  const [submitted, setSubmitted] = useState<Report | null>(null);
  const [analysisReviewed, setAnalysisReviewed] = useState(!saved.analysis);
  const createReport = useCreateReport();
  const submitReport = useSubmitReport();
  const qc = useQueryClient();
  const [, navigate] = useLocation();
  useEffect(() => {
    if (saved.evidenceIds.length === 0) navigate("/camera");
  }, []);
  function locate() {
    setGeoMessage("Joylashuv olinmoqda");
    navigator.geolocation?.getCurrentPosition(position => {
      setCoords({ latitude: position.coords.latitude, longitude: position.coords.longitude, accuracyMeters: position.coords.accuracy });
      setGeoMessage("Joylashuv qo‘shildi");
    }, () => setGeoMessage("Joylashuv olinmadi. Manzilni qo‘lda yozishingiz mumkin."), { timeout: 8000, enableHighAccuracy: true });
  }
  function toggleIssue(issue: string) { setIssues(old => old.includes(issue) ? old.filter(x => x !== issue) : [...old, issue]); }
  async function createDraft(event: FormEvent) {
    event.preventDefault(); setError("");
    if (!category || !issues.length || !description.trim()) { setError("Kategoriya, kamida bitta belgi va izohni kiriting."); return; }
    try {
      const report = await createReport.mutateAsync({ data: { productCategory: category, productName: name.trim() || null, violationTypes: issues, description: description.trim(), locationAddress: address.trim() || null, ...coords, evidenceIds: saved.evidenceIds, aiAnalysis: saved.analysis } });
      setCreated(report); await Promise.all([
        qc.invalidateQueries({ queryKey: getListReportsQueryKey() }),
        qc.invalidateQueries({ queryKey: getListReportsQueryKey({ page: 1, pageSize: 4 }) }),
      ]);
    } catch { setError("Qoralama saqlanmadi. Ma’lumotlaringizni saqlab, qayta urinib ko‘ring."); }
  }
  async function confirmSubmit() {
    if (!created || !agreed) return;
    try {
      const report = await submitReport.mutateAsync({ id: created.id, data: { confirmation: true } });
      await Promise.all([
        qc.invalidateQueries({ queryKey: getListReportsQueryKey() }),
        qc.invalidateQueries({ queryKey: getListReportsQueryKey({ page: 1, pageSize: 4 }) }),
        qc.invalidateQueries({ queryKey: getGetReportQueryKey(report.id) }),
        qc.invalidateQueries({ queryKey: getGetReportTimelineQueryKey(report.id) }),
      ]);
      sessionStorage.removeItem(storageKey); setSubmitted(report);
    } catch { setError("Tasdiq yuborilmadi. Qoralama saqlangan — qayta urinib ko‘ring."); }
  }
  return <Shell><div className="content-width page-enter form-page">
    {submitted ? <section className="report-success" data-testid="report-submit-success">
      <div className="success-mark"><Check size={39} strokeWidth={3} /></div>
      <span className="eyebrow">MUROJAAT QABUL QILINDI</span>
      <h1>Murojaat yuborildi</h1>
      <p>U•CAN murojaatingizni qabul qildi. Jarayon o‘zgarganda holatini shu ilovada kuzatishingiz mumkin.</p>
      <div className="success-report-id"><small>MUROJAAT ID</small><b>{submitted.reportId}</b></div>
      <Link href={`/reports/${submitted.id}`} className="button button-primary full-button" data-testid="link-success-track">Holatini kuzatish <ArrowRight size={17} /></Link>
      <Link href="/" className="success-home-link" data-testid="link-success-home">Bosh sahifa</Link>
    </section> : <>
    <div className="backline"><Link href="/camera" className="back-link" data-testid="link-back-camera"><ArrowLeft size={16} /> Dalilga qaytish</Link><span className="flow-step">2 / 3 <b>{created ? "Tasdiq" : analysisReviewed ? "Ma’lumot" : "Tahlil"}</b></span></div>
    {!created && saved.analysis && !analysisReviewed ? <section className="analysis-review-screen" data-testid="analysis-review-screen">
      <PageTitle eyebrow="2-QADAM / 3" title="AI tahlil natijasi" description="Dastlabki topilmalarni tekshiring. Yakuniy xulosani vakolatli mutaxassis beradi." />
      <div className="analysis-alert">
        <span className="analysis-alert-kicker">EHTIMOLIY QOIDABUZARLIK</span>
        <h2>{saved.analysis.detectedIssues[0] || "Mahsulotni tekshirish tavsiya etiladi"}</h2>
        <p>Ishonchlilik: <b>{Math.round(saved.analysis.confidence * 100)}%</b> · Yakuniy xulosani vakolatli organ beradi.</p>
      </div>
      <div className="analysis-facts">
        <div><span>Kategoriya</span><b>{saved.analysis.productCategory || "Aniqlanmadi"}</b></div>
        <div><span>Shtrix-kod</span><b>{saved.analysis.barcode || "Aniqlanmadi"}</b></div>
        <div><span>Muddat (OCR)</span><b>{saved.analysis.expirationDate || "Aniqlanmadi"}</b></div>
        <div><span>Vizual topilmalar</span><b>{saved.analysis.detectedIssues.join(", ") || "Aniqlanmadi"}</b></div>
      </div>
      <label className="field-label analysis-category">Kategoriyani tasdiqlang yoki o‘zgartiring
        <select value={category} onChange={e => setCategory(e.target.value)} data-testid="select-analysis-category"><option value="">Kategoriyani tanlang</option>{categoryOptions.map(option => <option key={option} value={option}>{option}</option>)}</select>
      </label>
      <div className="analysis-issues-title">Topilmalarni tasdiqlang yoki o‘zgartiring</div>
      <div className="analysis-issue-chips">{Array.from(new Set([...issueOptions, ...saved.analysis.detectedIssues])).map(issue => <label key={issue} className={`analysis-issue-chip ${issues.includes(issue) ? "selected" : ""}`}><input type="checkbox" checked={issues.includes(issue)} onChange={() => toggleIssue(issue)} /><span>{issue}</span></label>)}</div>
      <p className="analysis-explanation">{saved.analysis.explanation}</p>
      <div className="analysis-review-actions">
        <Button onClick={() => setAnalysisReviewed(true)} data-testid="button-analysis-continue">Davom etish <ArrowRight size={17} /></Button>
        <Button variant="quiet" onClick={() => setAnalysisReviewed(true)} data-testid="button-analysis-skip">Tahlilsiz davom etish</Button>
      </div>
    </section> : !created ? <>
      <PageTitle eyebrow="YANGI MUROJAAT · 02" title="Topilmalarni ko‘rib chiqing" description="AI tahlili faqat yo‘l-yo‘riq. Maydonlarni tekshiring va o‘zingiz to‘g‘rilang." />
      <form onSubmit={createDraft} className="report-form">
        <div className="form-main">
          <section className="form-section"><div className="form-section-head"><span className="form-index">A</span><div><h2>Mahsulot haqida</h2><p>Topilgan ma’lumotlarni tasdiqlang yoki o‘zgartiring.</p></div></div>
            {saved.analysis?.explanation && <div className="ai-explanation"><Sparkles size={16} /><div><b>AI dastlabki izohi</b><p>{saved.analysis.explanation}</p></div><span className="preliminary-tag">DASTLABKI</span></div>}
            <label className="field-label">Mahsulot kategoriyasi <span>*</span><select value={category} onChange={e => setCategory(e.target.value)} data-testid="select-category"><option value="">Kategoriyani tanlang</option>{categoryOptions.map(opt => <option key={opt} value={opt}>{opt}</option>)}</select></label>
            <label className="field-label">Mahsulot nomi <small>ixtiyoriy</small><input value={name} onChange={e => setName(e.target.value)} placeholder="Masalan, sut mahsuloti" data-testid="input-product-name" /></label>
            {(saved.analysis?.barcode || saved.analysis?.expirationDate || saved.analysis?.manufacturingDate) && <div className="detected-fields">{saved.analysis.barcode && <span><small>Shtrix-kod</small><b>{saved.analysis.barcode}</b></span>}{saved.analysis.expirationDate && <span><small>Yaroqlilik muddati</small><b>{saved.analysis.expirationDate}</b></span>}{saved.analysis.manufacturingDate && <span><small>Ishlab chiqarilgan</small><b>{saved.analysis.manufacturingDate}</b></span>}</div>}
          </section>
          <section className="form-section"><div className="form-section-head"><span className="form-index">B</span><div><h2>Qanday muammo ko‘rdingiz?</h2><p>Barcha mos belgilarni tanlang.</p></div></div>
            <div className="issue-grid">{Array.from(new Set([...issueOptions, ...(saved.analysis?.detectedIssues || [])])).map((issue, index) => <label key={issue} className={`issue-option ${issues.includes(issue) ? "selected" : ""}`} data-testid={`option-issue-${index}`}><input type="checkbox" checked={issues.includes(issue)} onChange={() => toggleIssue(issue)} /><span className="custom-check">{issues.includes(issue) && <Check size={12} />}</span>{issue}</label>)}</div>
          </section>
          <section className="form-section"><div className="form-section-head"><span className="form-index">C</span><div><h2>Vaziyatni tasvirlang</h2><p>Nima bo‘lganini, qachon va qayerda ko‘rganingizni yozing.</p></div></div>
            <label className="field-label">Murojaat izohi <span>*</span><textarea rows={5} maxLength={5000} value={description} onChange={e => setDescription(e.target.value)} placeholder="Mahsulotni qayerdan oldingiz? Qanday belgilar e’tiboringizni tortdi?" data-testid="input-description" /><span className="field-foot">{description.length}/5000</span></label>
          </section>
          <section className="form-section"><div className="form-section-head"><span className="form-index">D</span><div><h2>Joylashuv</h2><p>Manzil ko‘rib chiqishga yordam beradi. Aniq manzil bo‘lmasa, tuman yoki do‘kon nomini kiriting.</p></div></div>
            <label className="field-label">Manzil yoki hudud <input value={address} onChange={e => setAddress(e.target.value)} placeholder="Viloyat, tuman, do‘kon nomi" data-testid="input-address" /></label>
            <button type="button" className="location-button" onClick={locate} data-testid="button-use-location"><MapPin size={16} /> Joriy joylashuvni qo‘shish <span>{geoMessage || (coords.latitude ? "Joylashuv qo‘shildi" : "ixtiyoriy")}</span></button>
          </section>
        </div>
        <aside className="form-summary">
          <div className="summary-block"><span className="eyebrow">MUROJAAT XULOSASI</span><div className="summary-evidence">{saved.evidence.map((item, i) => <span key={item.id} className="summary-thumb">{item.localUrl && item.kind === "photo" ? <img src={item.localUrl} alt="" /> : item.kind === "video" ? <Video size={16} /> : <ImageIcon size={16} />}{i === 0 && saved.evidence.length > 1 && <small>+{saved.evidence.length - 1}</small>}</span>).slice(0, 1)}<div><b>{saved.evidence.length} ta dalil</b><small>Yaxlitlik xeshi saqlangan</small></div></div>
            <div className="summary-line"><span>Kategoriya</span><b>{category || "Tanlanmagan"}</b></div><div className="summary-line"><span>Belgilangan holat</span><b>{issues.length || "0"}</b></div><div className="summary-line"><span>Joylashuv</span><b>{address || (coords.latitude ? "GPS qo‘shildi" : "Ko‘rsatilmagan")}</b></div>
            {saved.analysis && <div className="summary-ai"><Sparkles size={14} /><span>AI tahlili mavjud</span><b>{Math.round(saved.analysis.confidence * 100)}%</b></div>}
          </div>
          {error && <div className="inline-error form-error" data-testid="text-form-error"><AlertCircle size={15} />{error}</div>}
          <Button className="full-button" type="submit" disabled={createReport.isPending} data-testid="button-save-draft">{createReport.isPending ? <><LoaderCircle size={16} className="spin" /> Saqlanmoqda</> : <>Tasdiqlashga o‘tish <ArrowRight size={16} /></>}</Button>
          <div className="privacy-note"><ShieldCheck size={15} /><span>Ma’lumot U•CAN murojaatini ko‘rib chiqish uchun ishlatiladi.</span></div>
        </aside>
      </form>
    </> : <div className="confirmation-wrap">
      <PageTitle eyebrow="YANGI MUROJAAT · 03" title="Yuborishdan oldin tasdiqlang" description="Murojaatni U•CAN tizimiga kiritish uchun aniq roziligingiz kerak." />
      <div className="confirmation-card">
        <div className="confirm-icon"><FileCheck2 size={24} /></div><div className="confirm-id"><span>QORALAMA RAQAMI</span><b>{created.reportId}</b></div>
        <h2>{created.productName || created.productCategory}</h2><p>{created.description}</p>
        <div className="confirm-review"><span><ImageIcon size={16} /> {created.evidenceCount} ta dalil</span><span><ListFilter size={16} /> {created.violationTypes.length} ta belgi</span><span><MapPin size={16} /> {created.locationAddress || "Joylashuv ko‘rsatilmagan"}</span></div>
        <div className="confirmation-facts">
          <div><span>Joylashuv</span><b>{created.locationAddress || "Ko‘rsatilmagan"}</b>{created.latitude !== null && created.latitude !== undefined && created.longitude !== null && created.longitude !== undefined && <small>{created.latitude.toFixed(5)}, {created.longitude.toFixed(5)}</small>}</div>
          <div><span>Dalillar to‘plami</span><b>{created.evidenceCount} ta fayl · {created.violationTypes.length} ta belgi</b><small>Surat, video va yozib olingan vaqt ma’lumotlari</small></div>
          {created.suggestedAuthority && <div><span>Taklif etilgan vakolatli organ</span><b>{created.suggestedAuthority}</b></div>}
          {created.aiConfidence !== null && created.aiConfidence !== undefined && <div><span>AI dastlabki ishonchliligi</span><b>{Math.round(created.aiConfidence * 100)}%</b><small>Yakuniy qaror emas</small></div>}
        </div>
        <label className="confirmation-check"><input type="checkbox" checked={agreed} onChange={e => setAgreed(e.target.checked)} data-testid="checkbox-confirm-submit" /><span className="custom-check">{agreed && <Check size={12} />}</span><span>Men kiritgan ma’lumot va dalillarni tekshirdim. Murojaatim U•CAN’da qabul qilinishi va U•CAN ko‘rib chiqish jarayonida ishlatilishiga roziman.</span></label>
        <div className="confirmation-caveat"><Info size={16} /><span>Bu tasdiq murojaatni U•CAN tizimiga kiritadi. U boshqa davlat idorasiga yuborildi degani emas.</span></div>
        {error && <p className="inline-error" data-testid="text-submit-error"><AlertCircle size={15} />{error}</p>}
         <div className="confirm-actions"><Button variant="outline" onClick={() => setCreated(null)} data-testid="button-edit-report"><ArrowLeft size={16} /> Tahrirlash</Button><Button onClick={() => void confirmSubmit()} disabled={!agreed || submitReport.isPending} data-testid="button-submit-report">{submitReport.isPending ? <><LoaderCircle size={16} className="spin" /> Yuborilmoqda</> : <>{agreed ? "Murojaatni yuborish" : "Avval tasdiqlang"} <ArrowRight size={16} /></>}</Button></div>
      </div>
    </div>}
    </>}
  </div></Shell>;
}

function ReportsPage() {
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  useEffect(() => setPage(1), [search, status]);
  const params = useMemo(() => ({ search: search || undefined, status: (status || undefined) as ReportStatus | undefined, page, pageSize: 25 }), [search, status, page]);
  const reports = useListReports(params, { query: { queryKey: getListReportsQueryKey(params) } });
  return <Shell><div className="content-width page-enter">
    <PageTitle eyebrow="FUQAROLAR MAYDONI" title="Murojaatlarim" description="U•CAN’da qabul qilingan xabarlaringiz va amaldagi ko‘rib chiqish holati." action={<Link href="/camera" className="button button-primary" data-testid="link-create-report"><Plus size={17} /> Yangi murojaat</Link>} />
    <div className="list-toolbar"><label className="searchbox"><Search size={17} /><input value={search} onChange={e => setSearch(e.target.value)} placeholder="Raqam yoki mahsulot nomi" aria-label="Murojaat qidirish" data-testid="input-report-search" />{search && <button onClick={() => setSearch("")} data-testid="button-clear-search"><X size={14} /></button>}</label><label className="filter-select"><SlidersHorizontal size={16} /><select value={status} onChange={e => setStatus(e.target.value)} aria-label="Holat bo‘yicha saralash" data-testid="select-report-status"><option value="">Barcha holatlar</option>{statuses.map(s => <option key={s} value={s}>{statusLabels[s]}</option>)}</select><ChevronDown size={14} /></label><span className="results-count">{reports.data?.total ?? "—"} ta murojaat</span></div>
     {reports.isLoading ? <div className="report-list-skeleton">{[1,2,3].map(i => <div className="skeleton" key={i}></div>)}</div> : reports.isError ? <ErrorState retry={() => reports.refetch()} /> : reports.data?.items.length ? <><div className="report-cards">{reports.data.items.map(r => <ReportRow key={r.id} report={r} />)}</div><Pagination page={page} pageSize={25} total={reports.data.total} onChange={setPage} /></> : <EmptyReports />}
  </div></Shell>;
}

function ReportDetailPage({ admin = false }: { admin?: boolean }) {
  const [, params] = useRoute(admin ? "/admin/reports/:id" : "/reports/:id");
  const id = params?.id || "";
  const report = useGetReport(id, { query: { enabled: !!id, queryKey: getGetReportQueryKey(id) } });
  const timeline = useGetReportTimeline(id, { query: { enabled: !!id, queryKey: getGetReportTimelineQueryKey(id) } });
  const updateStatus = useUpdateReportStatus();
  const qc = useQueryClient();
  const [nextStatus, setNextStatus] = useState<ReportStatus | "">("");
  const [publicComment, setPublicComment] = useState("");
  const [internalNote, setInternalNote] = useState("");
  const [adminMessage, setAdminMessage] = useState("");
  const item = report.data;
  async function saveAdminStatus() {
    if (!item) return;
    const status = nextStatus || item.status;
    if (status === "Rad etildi" && !publicComment.trim()) {
      setAdminMessage("Rad etish sababini foydalanuvchiga ko‘rinadigan izohda kiriting.");
      return;
    }
    setAdminMessage("");
    try {
      await updateStatus.mutateAsync({
        id: item.id,
        data: {
          status,
          reason: status === "Rad etildi" ? publicComment.trim() : null,
          publicComment: publicComment.trim() || null,
          internalNote: internalNote.trim() || null,
        },
      });
      await Promise.all([
        qc.invalidateQueries({ queryKey: getGetReportQueryKey(item.id) }),
        qc.invalidateQueries({ queryKey: getGetReportTimelineQueryKey(item.id) }),
        qc.invalidateQueries({ queryKey: getListAdminReportsQueryKey() }),
        qc.invalidateQueries({ queryKey: getGetAdminDashboardQueryKey() }),
      ]);
      setPublicComment("");
      setInternalNote("");
      setNextStatus("");
      setAdminMessage("Holat va murojaat tarixi yangilandi. Telegram xabari sozlanmagan.");
    } catch {
      setAdminMessage("Holatni saqlab bo‘lmadi. Ruxsat va maydonlarni tekshiring.");
    }
  }
  return <Shell admin={admin}><div className="content-width page-enter">
    <div className="backline"><Link href={admin ? "/admin/reports" : "/reports"} className="back-link" data-testid="link-back-reports"><ArrowLeft size={16} /> {admin ? "Murojaatlar" : "Murojaatlarim"}</Link><span className="detail-report-number">{item?.reportId || "Murojaat tafsilotlari"}</span></div>
    {report.isLoading ? <LoadState label="Murojaat yuklanmoqda" /> : report.isError || !item ? <ErrorState retry={() => report.refetch()} message="Murojaatni yuklab bo‘lmadi." /> : <>
      <div className="detail-header"><div><span className="eyebrow">MUROJAAT · {item.reportId}</span><h1>{item.productName || item.productCategory}</h1><p>Yuborilgan {fmtDate(item.createdAt)}</p></div><span className={statusClass(item.status)}>{statusLabels[item.status] || item.status}</span></div>
      <div className="detail-columns">
        <div className="detail-main">
          <section className="detail-card"><div className="detail-card-heading"><div><span className="eyebrow">KO‘RIB CHIQISH</span><h2>Haqiqiy jarayon holati</h2></div><Clock3 size={18} /></div>
            {timeline.isLoading ? <LoadState label="Jarayon tarixi yuklanmoqda" /> : timeline.isError ? <ErrorState retry={() => timeline.refetch()} /> : timeline.data?.length ? <div className="timeline">{timeline.data.map((event, index) => <TimelineItem event={event} key={event.id} last={index === timeline.data!.length - 1} />)}</div> : <div className="timeline-empty"><Clock3 size={17} /><span>Hozircha qayd etilgan voqea yo‘q.</span></div>}
          </section>
          <section className="detail-card"><div className="detail-card-heading"><div><span className="eyebrow">{admin ? "FUQARO BAYONOTI" : "SIZNING BAYONOTINGIZ"}</span><h2>Muammo tafsilotlari</h2></div><FileText size={18} /></div><div className="issue-tags">{item.violationTypes.map((x, i) => <span key={i}>{x}</span>)}</div><p className="detail-description">{item.description}</p>{item.locationAddress && <div className="detail-location"><MapPin size={16} /> {item.locationAddress}{item.latitude && item.longitude && <span>{item.latitude.toFixed(4)}, {item.longitude.toFixed(4)}</span>}</div>}</section>
          {item.aiAnalysis && <section className="detail-card ai-detail"><div className="detail-card-heading"><div><span className="eyebrow">AI TAHLILI · DASTLABKI</span><h2>Yordamchi topilmalar</h2></div><Sparkles size={18} /></div><p>{item.aiAnalysis.explanation}</p><div className="confidence-bar"><span>Model ishonch ko‘rsatkichi</span><b>{Math.round(item.aiAnalysis.confidence * 100)}%</b></div><small>Bu yakuniy xulosa emas. Mutaxassis tekshiruvi talab qilinishi mumkin.</small></section>}
          {admin && <section className="detail-card">
            <div className="detail-card-heading"><div><span className="eyebrow">ADMINISTRATOR AMALI</span><h2>Holatni boshqarish</h2></div><ShieldCheck size={18} /></div>
            <label className="field-label">Murojaat holati<select value={nextStatus || item.status} onChange={e => setNextStatus(e.target.value as ReportStatus)} data-testid="select-admin-detail-status">{statuses.map(status => <option key={status} value={status}>{statusLabels[status]}</option>)}</select></label>
            <label className="field-label">Foydalanuvchiga ko‘rinadigan izoh<textarea rows={3} value={publicComment} onChange={e => setPublicComment(e.target.value)} maxLength={2000} placeholder="Holat yoki ko‘rilgan chora haqida izoh" data-testid="input-admin-detail-comment" /></label>
            <label className="field-label">Ichki izoh<textarea rows={3} value={internalNote} onChange={e => setInternalNote(e.target.value)} maxLength={2000} placeholder="Faqat xodimlar ko‘radigan qayd" data-testid="input-admin-detail-note" /></label>
            {adminMessage && <p className="inline-error" role="status" data-testid="status-admin-detail">{adminMessage}</p>}
            <Button onClick={() => void saveAdminStatus()} disabled={updateStatus.isPending} data-testid="button-admin-save-status">{updateStatus.isPending ? "Saqlanmoqda…" : "Holatni va izohlarni saqlash"}</Button>
          </section>}
        </div>
        <aside className="detail-side">
          <section className="detail-card evidence-card"><div className="detail-card-heading"><div><span className="eyebrow">DALILLAR</span><h2>{item.evidence.length} ta fayl</h2></div><ShieldCheck size={18} /></div>
            {item.evidence.length ? <div className="detail-evidence-list">{item.evidence.map(e => <EvidenceTile key={e.id} evidence={e} />)}</div> : <div className="no-evidence">Dalil biriktirilmagan.</div>}</section>
          <div className="tracking-note"><ShieldCheck size={17} /><div><b>Faqat qayd etilgan voqealar</b><p>Bu yerda ko‘rsatilgan bosqichlar U•CAN tizimida haqiqatan qayd qilingan.</p></div></div>
        </aside>
      </div>
    </>}
  </div></Shell>;
}
function TimelineItem({ event, last }: { event: TimelineEvent; last: boolean }) {
  return <div className={`timeline-item ${last ? "last" : ""}`} data-testid={`timeline-event-${event.id}`}><div className="timeline-rail"><span>{event.status === "Hal etildi" ? <Check size={12} /> : <span></span>}</span>{!last && <i></i>}</div><div className="timeline-content"><div className="timeline-top"><b>{event.event || (event.status ? statusLabels[event.status] : "Jarayon yangilandi")}</b>{event.status && <span className={statusClass(event.status)}>{statusLabels[event.status]}</span>}</div>{event.note && <p>{event.note}</p>}<small>{fmtDate(event.createdAt)}</small></div></div>;
}
function EvidenceTile({ evidence }: { evidence: Evidence }) {
  const mediaUrl = evidence.viewUrl;
  return <div className="detail-evidence" data-testid={`evidence-${evidence.id}`}><div className="detail-evidence-thumb">{evidence.kind === "photo" ? <img src={mediaUrl} alt="Murojaat dalili" /> : <span><Video size={20} /></span>}</div><div className="detail-evidence-info"><b>{evidence.kind === "video" ? "Video dalil" : "Surat dalil"}</b><small>{fmtDate(evidence.capturedAt)}</small><div className="hash-line"><Fingerprint size={12} /> SHA-256: {evidence.sha256.slice(0, 14)}…</div></div></div>;
}

function ProfilePage() {
  const profile = useGetProfile();
  const update = useUpdateProfile();
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const [language, setLanguage] = useState<"uz" | "ru" | "en">("uz");
  const [notifications, setNotifications] = useState(true);
  const [savedMessage, setSavedMessage] = useState("");
  useEffect(() => { if (profile.data) { setName(profile.data.fullName); setLanguage(profile.data.language); setNotifications(profile.data.notificationsEnabled); } }, [profile.data]);
  async function saveProfile(e: FormEvent) {
    e.preventDefault(); setSavedMessage("");
    try { const updated = await update.mutateAsync({ data: { fullName: name, language, notificationsEnabled: notifications } }); qc.setQueryData(getGetProfileQueryKey(), updated); setSavedMessage("O‘zgarishlar saqlandi."); }
    catch { setSavedMessage("Saqlash amalga oshmadi. Qayta urinib ko‘ring."); }
  }
  return <Shell><div className="content-width page-enter">
     <PageTitle eyebrow="HISOB SOZLAMALARI" title="Profilim" description="Shaxsiy ma’lumotlar va saqlanadigan afzalliklaringizni boshqaring." />
    {profile.isLoading ? <LoadState label="Profil yuklanmoqda" /> : profile.isError ? <ErrorState retry={() => profile.refetch()} /> : profile.data ? <div className="profile-layout">
       <aside className="profile-overview"><div className="profile-avatar">{name.slice(0,1).toUpperCase() || "U"}</div><h2>{profile.data.fullName}</h2><p>Telegram ID: {profile.data.telegramId}</p><div className="profile-contact"><span>Ism</span><b>{profile.data.fullName}</b><span>Telefon raqami</span><b>{profile.data.phone || "Kiritilmagan"}</b></div><Link className="profile-reports-link" href="/reports" data-testid="link-profile-reports"><FileText size={17} /><b>Murojaatlarim</b><span>{profile.data.totalReports}</span><ChevronRight size={18} /></Link><div className="profile-divider"></div><div className="profile-stat"><span>Jami murojaatlar</span><b>{profile.data.totalReports}</b></div><div className="profile-stat"><span>Hal etilgan</span><b>{profile.data.resolvedReports}</b></div><div className="profile-secure"><ShieldCheck size={16} /> Telegram orqali tasdiqlangan hisob</div></aside>
      <form className="profile-form" onSubmit={saveProfile}>
        <div className="profile-form-head"><div><span className="eyebrow">SHAXSIY MA’LUMOTLAR</span><h2>Ko‘rinadigan profil</h2></div><UserRound size={18} /></div>
        <label className="field-label">To‘liq ism<input value={name} onChange={e => setName(e.target.value)} required maxLength={160} data-testid="input-profile-name" /></label>
        <label className="field-label">Telegram ID<input value={profile.data.telegramId} readOnly data-testid="input-profile-telegram-id" /><small>Admin ruxsatini sozlash uchun ushbu ID kerak bo‘lishi mumkin.</small></label>
        <label className="field-label">Tasdiqlangan telefon<input value={profile.data.phone || ""} readOnly data-testid="input-profile-phone" /><small>Telefon raqamini botda o‘zingizning kontaktingizni yuborib tasdiqlaysiz.</small></label>
        <div className="profile-form-head preference-head"><div><span className="eyebrow">AFZALLIKLAR</span><h2>Til va xabarlar</h2></div><Globe2 size={18} /></div>
         <label className="field-label">Afzal til<select value={language} onChange={e => setLanguage(e.target.value as "uz" | "ru" | "en")} data-testid="select-language"><option value="uz">O‘zbekcha</option><option value="ru">Русский</option><option value="en">English</option></select><small>Til tanlovi saqlanadi. Hozirgi interfeys o‘zbek tilida.</small></label>
         <label className="toggle-row"><span><b>Murojaat yangiliklari</b><small>Ilova ichida jonli yangilanishlar. Telegram/email xabarlari ulanmagan.</small></span><input type="checkbox" checked={notifications} onChange={e => setNotifications(e.target.checked)} data-testid="toggle-notifications" /><span className="toggle-visual"></span></label>
        {savedMessage && <div className={`save-message ${savedMessage.startsWith("O‘zgarish") ? "success-message" : "error-message"}`} role="status" data-testid="status-profile-save">{savedMessage}</div>}
        <Button type="submit" disabled={update.isPending} data-testid="button-save-profile">{update.isPending ? <><LoaderCircle size={15} className="spin" /> Saqlanmoqda</> : "O‘zgarishlarni saqlash"}</Button>
      </form>
    </div> : null}
  </div></Shell>;
}

function AdminOverview() {
  const dashboard = useGetAdminDashboard();
  const integrations = useGetIntegrationStatus();
  const metrics = dashboard.data;
  const statCards = metrics ? [
    { label: "Jami murojaatlar", value: metrics.total, icon: FileText, tone: "blue" },
    { label: "Yangi murojaatlar", value: metrics.newReports, icon: Plus, tone: "amber" },
    { label: "Ko‘rib chiqilmoqda", value: metrics.underReview, icon: Clock3, tone: "violet" },
    { label: "Hal etilgan", value: metrics.resolved, icon: CheckCircle2, tone: "green" },
  ] : [];
  return <Shell admin><div className="content-width page-enter">
    <PageTitle eyebrow="U•CAN · XODIMLAR" title="Umumiy ko‘rinish" description="Bazadagi murojaatlar, qayd qilingan faollik va tizim holati." action={<Link href="/admin/reports" className="button button-primary" data-testid="link-admin-reports"><FileText size={16} /> Murojaatlarni ko‘rish <ArrowRight size={15} /></Link>} />
    {dashboard.isLoading ? <div className="metric-skeletons">{[1,2,3,4].map(i => <div className="skeleton" key={i}></div>)}</div> : dashboard.isError ? <ErrorState retry={() => dashboard.refetch()} /> : metrics && <>
      <div className="admin-stats">{statCards.map(card => <div className="admin-stat-card" key={card.label} data-testid={`metric-${card.label.replaceAll(" ", "-")}`}><span className={`admin-stat-icon ${card.tone}`}><card.icon size={18} /></span><span className="eyebrow">{card.label}</span><strong>{card.value.toLocaleString("uz-UZ")}</strong><span className="metric-baseline">Ma’lumotlar bazasidan</span></div>)}</div>
      <div className="admin-overview-grid">
        <section className="admin-card category-card"><div className="admin-card-head"><div><span className="eyebrow">TASNIF</span><h2>Kategoriyalar bo‘yicha</h2></div><ListFilter size={17} /></div>
          {metrics.categories.length ? <div className="category-bars">{metrics.categories.map((item, index) => {
            const max = Math.max(...metrics.categories.map(c => c.count), 1);
            return <div className="category-bar-row" key={item.category} data-testid={`category-count-${index}`}><div><b>{item.category}</b><span>{item.count}</span></div><div className="bar-track"><span style={{ width: `${Math.max(3, item.count / max * 100)}%` }}></span></div></div>;
          })}</div> : <div className="admin-empty">Hozircha qayd etilgan kategoriya yo‘q.</div>}
          {metrics.averageProcessingHours !== null && <div className="avg-processing"><span>O‘rtacha ko‘rib chiqish</span><b>{metrics.averageProcessingHours.toLocaleString("uz-UZ")} soat</b></div>}
        </section>
        <section className="admin-card activity-card"><div className="admin-card-head"><div><span className="eyebrow">AUDIT TARIXI</span><h2>So‘nggi voqealar</h2></div><Clock3 size={17} /></div>
          {metrics.recentActivity.length ? <div className="admin-activity">{metrics.recentActivity.map((event, i) => <div className="activity-row" key={event.id} data-testid={`activity-event-${event.id}`}><span className={`activity-bullet bullet-${i % 3}`}></span><div><b>{event.event}</b>{event.note && <p>{event.note}</p>}<small>{fmtDate(event.createdAt)}{event.status ? ` · ${statusLabels[event.status] || event.status}` : ""}</small></div></div>)}</div> : <div className="admin-empty">Hali audit voqealari qayd qilinmagan.</div>}
        </section>
      </div>
      <section className="integration-section"><div><span className="eyebrow">XIZMATLAR</span><h2>Integratsiya holati</h2><p>Ulanish holati API’dan olinadi; u ishlash kafolati emas.</p></div>
        {integrations.isLoading ? <div className="skeleton integration-skeleton"></div> : integrations.isError ? <button className="integration-refresh" onClick={() => integrations.refetch()} data-testid="button-retry-integrations">Holatni qayta yuklash <RefreshCw size={14} /></button> : <div className="integration-list">{(Array.isArray(integrations.data) ? integrations.data : (integrations.data as unknown as { items?: typeof integrations.data } | undefined)?.items || []).map((integration, i) => <div className="integration-item" key={integration.name} data-testid={`integration-${i}`}><span className={`integration-status ${integration.state === "error" ? "is-error" : integration.state === "operational" || integration.state === "configured" ? "is-ok" : "is-muted"}`}></span><div><b>{integration.name}</b><small>{integration.detail}</small></div><span className="integration-state">{integration.state.replaceAll("_", " ")}</span></div>)}</div>}
      </section>
    </>}
  </div></Shell>;
}

function AdminReportsPage() {
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("");
  const [page, setPage] = useState(1);
  const [exporting, setExporting] = useState(false);
  useEffect(() => setPage(1), [search, filter]);
  const params = useMemo(() => ({ search: search || undefined, status: (filter || undefined) as ReportStatus | undefined, page, pageSize: 25 }), [search, filter, page]);
  const list = useListAdminReports(params, { query: { queryKey: getListAdminReportsQueryKey(params) } });
  const updateStatus = useUpdateReportStatus();
  const qc = useQueryClient();
  const [reason, setReason] = useState<Record<string, string>>({});
  async function exportCsv() {
    setExporting(true);
    try {
      const url = new URL(`${basePath}/api/admin/reports/export`, window.location.origin);
      if (search) url.searchParams.set("search", search);
      if (filter) url.searchParams.set("status", filter);
      const response = await fetch(url, { credentials: "same-origin" });
      if (!response.ok) throw new Error("CSV export failed");
      const objectUrl = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = objectUrl;
      link.download = `ucan-reports-${new Date().toISOString().slice(0, 10)}.csv`;
      link.click();
      URL.revokeObjectURL(objectUrl);
    } catch {
      window.alert("CSV faylini yuklab bo‘lmadi. Ruxsat va tarmoqni tekshiring.");
    } finally {
      setExporting(false);
    }
  }
  async function changeStatus(report: Report, status: ReportStatus) {
    const comment = reason[report.id]?.trim() || "";
    if (status === "Rad etildi" && !comment) {
      window.alert("Rad etish sababini kiriting.");
      return;
    }
    try {
      await updateStatus.mutateAsync({ id: report.id, data: { status, reason: status === "Rad etildi" ? comment : null, publicComment: comment || null } });
      await Promise.all([
        qc.invalidateQueries({ queryKey: getListAdminReportsQueryKey() }),
        qc.invalidateQueries({ queryKey: getListAdminReportsQueryKey(params) }),
        qc.invalidateQueries({ queryKey: getGetAdminDashboardQueryKey() }),
        qc.invalidateQueries({ queryKey: getGetReportQueryKey(report.id) }),
        qc.invalidateQueries({ queryKey: getGetReportTimelineQueryKey(report.id) }),
      ]);
    } catch { window.alert("Holatni o‘zgartirib bo‘lmadi. Qayta urinib ko‘ring."); }
  }
  return <Shell admin><div className="content-width page-enter">
    <div className="backline"><Link href="/admin" className="back-link" data-testid="link-admin-overview"><ArrowLeft size={16} /> Umumiy ko‘rinish</Link><span className="staff-label"><ShieldCheck size={14} /> Vakolatli xodimlar</span></div>
    <PageTitle eyebrow="U•CAN · KO‘RIB CHIQISH" title="Murojaatlar" description="Barcha murojaatlarni ko‘ring, izohlang va qayd etilgan holatini o‘zgartiring." action={<Button variant="outline" onClick={() => void exportCsv()} disabled={exporting} data-testid="button-export-csv"><Download size={15} /> {exporting ? "Eksport qilinmoqda…" : "CSV eksport"}</Button>} />
    <div className="list-toolbar admin-toolbar"><label className="searchbox"><Search size={17} /><input value={search} onChange={e => setSearch(e.target.value)} placeholder="Raqam, mahsulot yoki izoh" aria-label="Murojaat qidirish" data-testid="input-admin-search" /></label><label className="filter-select"><SlidersHorizontal size={16} /><select value={filter} onChange={e => setFilter(e.target.value)} aria-label="Holat bo‘yicha filtrlash" data-testid="select-admin-status"><option value="">Barcha holatlar</option>{statuses.map(s => <option key={s} value={s}>{statusLabels[s]}</option>)}</select><ChevronDown size={14} /></label><span className="results-count">{list.data?.total ?? "—"} ta yozuv</span></div>
     {list.isLoading ? <div className="report-list-skeleton"><div className="skeleton"></div><div className="skeleton"></div><div className="skeleton"></div></div> : list.isError ? <ErrorState retry={() => list.refetch()} /> : list.data?.items.length ? <><div className="admin-report-list">{list.data.items.map(report => <article className="admin-report-card" key={report.id} data-testid={`admin-report-${report.id}`}>
      <div className="admin-report-top"><div><span className="report-number">{report.reportId}</span><h3>{report.productName || report.productCategory}</h3><small>{fmtDate(report.createdAt)} <span className="row-dot"></span> {report.evidenceCount} ta dalil</small></div><span className={statusClass(report.status)}>{statusLabels[report.status] || report.status}</span></div>
      <p className="admin-report-description">{report.description}</p><div className="admin-report-tags">{report.violationTypes.map((x,i) => <span key={i}>{x}</span>)}{report.locationAddress && <span><MapPin size={12} />{report.locationAddress}</span>}</div>
      <label className="staff-comment">Fuqaroga ko‘rinadigan izoh (ixtiyoriy)<input value={reason[report.id] || ""} onChange={e => setReason(old => ({ ...old, [report.id]: e.target.value }))} placeholder="Holat yangilanishi haqida qisqa izoh" maxLength={2000} data-testid={`input-public-comment-${report.id}`} /></label>
      <div className="admin-report-actions"><Link href={`/admin/reports/${report.id}`} className="text-link" data-testid={`link-review-${report.id}`}>Tafsilotlarni ko‘rish <ArrowRight size={14} /></Link><label className="status-change"><span>Holatni o‘zgartirish</span><select value={report.status} onChange={e => void changeStatus(report, e.target.value as ReportStatus)} disabled={updateStatus.isPending} data-testid={`select-status-${report.id}`}>{statuses.map(s => <option key={s} value={s}>{statusLabels[s]}</option>)}</select></label></div>
     </article>)}</div><Pagination page={page} pageSize={25} total={list.data.total} onChange={setPage} /></> : <div className="empty-state"><div className="empty-art"><div className="empty-page"><FileText size={25} /></div></div><h3>Murojaat topilmadi</h3><p>Qidiruv yoki holat filtrini o‘zgartirib ko‘ring.</p></div>}
  </div></Shell>;
}

function SuperAdminOnly({ children }: { children: ReactNode }) {
  const { user, isLoaded } = useTelegramAuth();
  if (!isLoaded) return <LoadState label="Vakolat tekshirilmoqda" />;
  if (!user) return <SignInRedirect />;
  if (user.role === "SUPER_ADMIN") return <>{children}</>;
  return ["REVIEWER", "ADMIN"].includes(user.role) ? <Redirect to="/admin" /> : <Redirect to="/" />;
}

const adminRoleLabels: Record<AdminUser["role"], string> = {
  CONSUMER: "Foydalanuvchi",
  REVIEWER: "Ko‘rib chiquvchi",
  ADMIN: "Administrator",
  SUPER_ADMIN: "Bosh administrator",
};

function AdminUsersPage() {
  const usersQuery = useListAdminUsers({ query: { queryKey: getListAdminUsersQueryKey() } });
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [feedback, setFeedback] = useState<Record<string, { kind: "success" | "error"; text: string }>>({});
  const updateRole = useUpdateAdminUserRole({
    mutation: {
      onSuccess: () => queryClient.invalidateQueries({ queryKey: getListAdminUsersQueryKey() }),
    },
  });
  const users = usersQuery.data?.users ?? [];
  const normalizedSearch = search.trim().toLocaleLowerCase("uz-UZ");
  const searchPhoneDigits = normalizedSearch.replace(/\D/g, "");
  const filteredUsers = users.filter(user =>
    !normalizedSearch ||
    user.fullName.toLocaleLowerCase("uz-UZ").includes(normalizedSearch) ||
    Boolean(searchPhoneDigits && (user.phone || "").replace(/\D/g, "").includes(searchPhoneDigits)),
  );

  async function changeRole(user: AdminUser, role: "ADMIN" | "CONSUMER") {
    if (!["CONSUMER", "ADMIN"].includes(user.role) || user.role === role) return;
    const confirmed = window.confirm(
      role === "ADMIN"
        ? `${user.fullName} hisobiga administrator ruxsatini bermoqchimisiz?`
        : `${user.fullName} hisobidan administrator ruxsatini olib tashlamoqchimisiz?`,
    );
    if (!confirmed) return;
    setFeedback(current => {
      const next = { ...current };
      delete next[user.telegramId];
      return next;
    });
    try {
      await updateRole.mutateAsync({ telegramId: user.telegramId, data: { role } });
      setFeedback(current => ({
        ...current,
        [user.telegramId]: {
          kind: "success",
          text: role === "ADMIN" ? "Administrator ruxsati berildi." : "Administrator ruxsati olib tashlandi.",
        },
      }));
    } catch {
      setFeedback(current => ({
        ...current,
        [user.telegramId]: { kind: "error", text: "Ruxsatni o‘zgartirib bo‘lmadi. Qayta urinib ko‘ring." },
      }));
    }
  }

  return <Shell admin><div className="content-width page-enter admin-users-page">
    <div className="backline">
      <Link href="/admin" className="back-link" data-testid="link-admin-overview"><ArrowLeft size={16} /> Umumiy ko‘rinish</Link>
      <span className="staff-label"><ShieldCheck size={14} /> Faqat bosh administrator</span>
    </div>
    <PageTitle eyebrow="U•CAN · RUXSATLAR" title="Foydalanuvchilar" description="Telegram hisoblari uchun administrator ruxsatlarini boshqaring. Yangi ruxsat foydalanuvchi Mini App’ni qayta ochganda ko‘rinadi." />
    <section className="admin-users-intro" aria-label="Ruxsatlar haqida">
      <span className="admin-users-intro-icon"><UserCog size={19} /></span>
      <div><b>Ruxsatlarni ehtiyotkorlik bilan boshqaring</b><p>Administratorlar murojaatlarni ko‘rishi va ko‘rib chiqishi mumkin. Bosh administratorlar va ko‘rib chiquvchilar bu sahifada o‘zgartirilmaydi.</p></div>
      <span className="admin-users-count" data-testid="text-admin-users-count">{usersQuery.data ? `${users.length} ta hisob` : "Hisoblar"}</span>
    </section>
    <div className="admin-users-toolbar">
      <label className="searchbox admin-users-search"><Search size={17} /><input value={search} onChange={event => setSearch(event.target.value)} placeholder="Ism yoki telefon raqami" aria-label="Ism yoki telefon raqami bo‘yicha qidirish" data-testid="input-admin-users-search" /></label>
      <span className="results-count" data-testid="text-admin-users-results">{filteredUsers.length} ta natija</span>
    </div>
    {usersQuery.isLoading ? <div className="admin-user-skeletons" data-testid="state-admin-users-loading" role="status" aria-label="Hisoblar yuklanmoqda">{[1, 2, 3].map(item => <div className="skeleton" key={item} />)}</div>
      : usersQuery.isError ? <ErrorState retry={() => usersQuery.refetch()} message="Hisoblar ro‘yxatini yuklab bo‘lmadi." />
      : users.length === 0 ? <div className="empty-state admin-users-empty" data-testid="state-admin-users-empty"><div className="empty-art"><Users size={25} /></div><h3>Hali Telegram hisobi yo‘q</h3><p>Hisoblar bot orqali ro‘yxatdan o‘tgach, shu yerda ko‘rinadi.</p></div>
      : filteredUsers.length === 0 ? <div className="empty-state admin-users-empty" data-testid="state-admin-users-no-results"><div className="empty-art"><Search size={23} /></div><h3>Hisob topilmadi</h3><p>Boshqa ism yoki telefon raqami bilan qidirib ko‘ring.</p></div>
      : <div className="admin-users-list" data-testid="list-admin-users">
        {filteredUsers.map(user => {
          const protectedUser = user.role === "SUPER_ADMIN";
          const managedRole = user.role === "CONSUMER" || user.role === "ADMIN";
          const currentFeedback = feedback[user.telegramId];
          return <article className="admin-user-row" key={user.telegramId} data-testid={`row-admin-user-${user.telegramId}`}>
            <div className="admin-user-avatar" aria-hidden="true">{user.fullName.trim().charAt(0).toLocaleUpperCase("uz-UZ") || "U"}</div>
            <div className="admin-user-details">
              <div className="admin-user-name-line"><b data-testid={`text-admin-user-name-${user.telegramId}`}>{user.fullName || "Ism ko‘rsatilmagan"}</b><span className={`admin-role-badge ${user.role.toLowerCase().replace("_", "-")}`} data-testid={`status-admin-user-role-${user.telegramId}`}>{adminRoleLabels[user.role]}</span></div>
              <div className="admin-user-meta"><span data-testid={`text-admin-user-phone-${user.telegramId}`}>{user.phone || "Telefon ko‘rsatilmagan"}</span><span>Qo‘shilgan: {fmtDate(user.createdAt)}</span></div>
              {currentFeedback && <p className={`admin-user-feedback ${currentFeedback.kind}`} role="status" data-testid={`status-admin-user-update-${user.telegramId}`}>{currentFeedback.text}</p>}
            </div>
            <div className="admin-user-action">
              {protectedUser
                ? <span className="protected-role"><ShieldCheck size={14} /> Himoyalangan</span>
                : managedRole
                  ? <label className="admin-role-select"><span className="sr-only">Ruxsatni o‘zgartirish: {user.fullName}</span><select value={user.role} onChange={event => void changeRole(user, event.target.value as "ADMIN" | "CONSUMER")} disabled={updateRole.isPending} data-testid={`select-admin-user-role-${user.telegramId}`}><option value="CONSUMER">Foydalanuvchi</option><option value="ADMIN">Administrator</option></select><ChevronDown size={14} /></label>
                  : <span className="admin-role-badge reviewer" data-testid={`status-admin-user-role-locked-${user.telegramId}`}>Alohida rol</span>}
            </div>
          </article>;
        })}
      </div>}
    <p className="admin-users-footnote"><ShieldCheck size={14} /> Ruxsat o‘zgarishlari serverda saqlanadi. Bosh administrator hisoblarini o‘zgartirib bo‘lmaydi.</p>
  </div></Shell>;
}

function NotFound() {
  return <Shell><div className="content-width not-found"><span className="eyebrow">404 · TOPILMADI</span><h1>Bu sahifa mavjud emas.</h1><p>Manzilni tekshiring yoki bosh sahifaga qayting.</p><Link href="/" className="button button-primary" data-testid="link-notfound-home">Bosh sahifaga qaytish <ArrowRight size={15} /></Link></div></Shell>;
}

function SignInPage() {
  const { botUrl, error } = useTelegramAuth();
  return <div className="auth-page">
    <div className="auth-context"><Brand /><span className="eyebrow">O‘ZBEKISTON MAHSULOT XAVFSIZLIGI</span><h1>Ovoz berish<br />xavfsizlikni<br /><em>kuchaytiradi.</em></h1><p>Mahsulot muammosini hujjatlashtiring va U•CAN’dagi ko‘rib chiqish jarayonini kuzating.</p><div className="auth-proof"><ShieldCheck size={17} /> Telegram orqali tasdiqlangan hisob</div></div>
    <div className="auth-form"><section className="telegram-login-card">
      <span className="telegram-login-icon"><Send size={22} /></span>
      <span className="eyebrow">TELEGRAM MINI APP</span>
      <h2>Telegram orqali kiring</h2>
      <p>Botda Start bosing, telefon raqamingizni va ismingizni yuboring. Keyin “Open App” tugmasini bosing — hisobingiz avtomatik ochiladi.</p>
      {error && <div className="telegram-login-error" role="alert">{error}</div>}
      {botUrl ? <a href={botUrl} target="_blank" rel="noreferrer" className="button button-primary" data-testid="link-open-telegram-bot"><Send size={17} /> Telegram botini ochish</a> : <div className="telegram-login-wait" role="status">Telegram bot sozlanmoqda. Birozdan so‘ng yangilang.</div>}
      <small>Telefon raqami faqat Telegramdagi o‘zingizning kontakt tugmangiz orqali qabul qilinadi.</small>
    </section></div>
  </div>;
}
function HomeRoute() {
  return <HomePage />;
}
function TelegramQueryClientCacheInvalidator() {
  const { user } = useTelegramAuth();
  const client = useQueryClient();
  const prevUser = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    const userId = user?.id ?? null;
    if (prevUser.current !== undefined && prevUser.current !== userId) client.clear();
    prevUser.current = userId;
  }, [user?.id, client]);
  return null;
}
function LiveReportUpdates() {
  const { user } = useTelegramAuth();
  const client = useQueryClient();
  useEffect(() => {
    if (!user) return;
    const stream = new EventSource(`${basePath}/api/events`);
    const refreshReports = () => {
      void Promise.all([
        client.invalidateQueries({ queryKey: getListReportsQueryKey() }),
        client.invalidateQueries({ queryKey: getListAdminReportsQueryKey() }),
        client.invalidateQueries({ queryKey: getGetAdminDashboardQueryKey() }),
        client.invalidateQueries({ queryKey: getGetProfileQueryKey() }),
        client.invalidateQueries({
          predicate: query => {
            const first = query.queryKey[0];
            return typeof first === "string" && first.startsWith("/api/reports/");
          },
        }),
      ]);
    };
    stream.addEventListener("report_status_changed", refreshReports);
    stream.addEventListener("new_report", refreshReports);
    stream.onerror = () => {
      // EventSource retries automatically; queries remain available while reconnecting.
    };
    return () => stream.close();
  }, [user?.id, client]);
  return null;
}
function Routed() {
  return <QueryClientProvider client={queryClient}>
    <TelegramAuthProvider>
      <TelegramQueryClientCacheInvalidator />
      <LiveReportUpdates />
      <Switch>
        <Route path="/" component={HomeRoute} />
        <Route path="/camera"><SignedInOnly><CapturePage /></SignedInOnly></Route>
        <Route path="/report/new"><SignedInOnly><ReportDraftPage /></SignedInOnly></Route>
        <Route path="/reports"><SignedInOnly><ReportsPage /></SignedInOnly></Route>
        <Route path="/reports/:id"><SignedInOnly><ReportDetailPage /></SignedInOnly></Route>
        <Route path="/profile"><SignedInOnly><ProfilePage /></SignedInOnly></Route>
        <Route path="/admin"><StaffOnly><AdminOverview /></StaffOnly></Route>
        <Route path="/admin/reports"><StaffOnly><AdminReportsPage /></StaffOnly></Route>
        <Route path="/admin/users"><SuperAdminOnly><AdminUsersPage /></SuperAdminOnly></Route>
        <Route path="/admin/reports/:id"><StaffOnly><ReportDetailPage admin /></StaffOnly></Route>
        <Route path="/sign-in/*?" component={SignInPage} />
        <Route path="/sign-up/*?" component={SignInPage} />
        <Route component={NotFound} />
      </Switch>
    </TelegramAuthProvider>
  </QueryClientProvider>;
}
function App() {
  return <WouterRouter base={basePath}><Routed /></WouterRouter>;
}

export default App;
