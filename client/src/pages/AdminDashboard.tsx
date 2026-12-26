import { useState, useEffect } from "react";
import { useAuth } from "@/hooks/useAuth";
import { useQuery, useMutation } from "@tanstack/react-query";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Progress } from "@/components/ui/progress";
import {
  ANNOUNCEMENT_BODY_MAX,
  ANNOUNCEMENT_TITLE_MAX,
  type AnnouncementAudience,
} from "@shared/announcementPolicy";
import {
  LayoutDashboard, Users, Car, MapPin, AlertTriangle, Building2,
  DollarSign, Award, TrendingUp, Shield, Activity,
  CheckCircle, XCircle, Eye, Ban, UserCheck, Clock,
  ChevronLeft, BarChart3, Brain, AlertCircle, BookOpen,
  RefreshCw, Loader2, ThumbsUp, ThumbsDown, Zap, Trash2, Banknote, FlaskConical, Train, Package,
  Route, Plus, Pencil, Siren, Phone, MapPinned, Megaphone, Send, FileBarChart
} from "lucide-react";
import { format } from "date-fns";
import { Link, useLocation } from "wouter";
import { AddressAutocomplete } from "@/components/AddressAutocomplete";
import { OrganizationsPanel } from "@/components/admin/OrganizationsPanel";
import { RentalPanel } from "@/components/admin/RentalPanel";
import { DriverBadges } from "@/components/admin/DriverBadges";
import { ReportsPanel } from "@/components/admin/ReportsPanel";
import { useFeatureFlags } from "@/hooks/useStripeConfig";
import type { AddressSuggestion } from "@/hooks/useGeocode";
import { DAY_NAMES, describeCircuitSchedule } from "@shared/circuitSchedule";

// Shared across the SOS panel, the sidebar badge, and the ack/resolve
// mutations so they read and invalidate the exact same cache entry. The high
// limit ensures no unresolved incident is hidden by the server's default cap.
/**
 * How often a queue of people waiting on an admin refreshes itself.
 *
 * Every query in this app is cached until something invalidates it
 * (staleTime: Infinity, no refetch on focus), which is right for a rider's
 * own screens and wrong for an approval queue: an admin who leaves the
 * dashboard open — or installs it and never closes it — sees whatever was
 * true when the page loaded. A driver who applied on 2026-09-22 waited
 * behind exactly that, invisible. The emergency and settlement queues
 * already poll for the same reason; these are the rest of them.
 */
const QUEUE_REFRESH = { refetchInterval: 30000, refetchIntervalInBackground: false, refetchOnWindowFocus: true, staleTime: 15000 } as const;

const SOS_INCIDENTS_KEY = "/api/admin/emergency-incidents?limit=500";
const AWAITING_SETTLEMENT_KEY = "/api/admin/rides/awaiting-settlement";

type AdminTab = "dashboard" | "organizations" | "rentals" | "announcements" | "sos" | "reconciliation" | "pricing" | "users" | "drivers" | "rides" | "circuits" | "disputes" | "lostfound" | "agents" | "payouts" | "finances" | "ownership" | "profits" | "activity" | "analytics" | "research" | "reports";

function useAdminNavPendingCounts(enabled: boolean) {
  const { data: pendingUsers = [] } = useQuery<any[]>({
    queryKey: ["/api/admin/users/pending"],
    ...QUEUE_REFRESH,
    enabled,
  });
  const { data: drivers = [] } = useQuery<any[]>({
    queryKey: ["/api/admin/drivers"],
    ...QUEUE_REFRESH,
    enabled,
  });
  const pendingDrivers = drivers.filter(
    (d) => !d.approvalStatus || d.approvalStatus === "pending",
  ).length;
  // Poll SOS every 20s so a new emergency shows in the sidebar badge even
  // when no dashboard tab was open at the moment it fired (the WebSocket push
  // only reaches already-open tabs).
  const { data: sos } = useQuery<{ incidents: any[] }>({
    queryKey: [SOS_INCIDENTS_KEY],
    refetchInterval: 20000,
    enabled,
  });
  const openSos = (sos?.incidents ?? []).filter((i) => i.status !== "resolved").length;
  // Poll the settlement-failure queue so a driver who did the work but wasn't
  // paid surfaces in the sidebar even if no admin is watching that tab.
  const { data: settlement } = useQuery<{ rides: any[] }>({
    queryKey: [AWAITING_SETTLEMENT_KEY],
    refetchInterval: 30000,
    enabled,
  });
  const stuckSettlements = (settlement?.rides ?? []).length;
  return { users: pendingUsers.length, drivers: pendingDrivers, sos: openSos, reconciliation: stuckSettlements };
}

export default function AdminDashboard() {
  const { user, isAuthenticated, isLoading: authLoading } = useAuth();
  const [activeTab, setActiveTab] = useState<AdminTab>("dashboard");
  const [, setLocation] = useLocation();
  const isAdmin = !!(user?.isAdmin || user?.isSuperAdmin);
  const pendingNav = useAdminNavPendingCounts(isAdmin);
  // Every hook runs before the guards below. A guard that returns early must
  // never sit above a hook, or the number of hooks changes between renders and
  // React throws #310 — the signed-in-admin crash the public-routes change hit
  // when authLoading flipped true→false and this hook ran only on the 2nd render.
  const flags = useFeatureFlags();

  if (authLoading) {
    return (
      <div className="flex items-center justify-center min-h-screen" data-testid="admin-loading">
        <Loader2 className="w-8 h-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <div className="flex items-center justify-center min-h-screen p-4" data-testid="admin-sign-in-prompt">
        <Card className="w-96">
          <CardContent className="pt-6 text-center space-y-3">
            <Shield className="w-16 h-16 mx-auto mb-2 text-muted-foreground" />
            <h2 className="text-xl font-bold">Admin sign-in</h2>
            <p className="text-muted-foreground text-sm">Sign in with an operator account to open the admin dashboard.</p>
            <div className="flex flex-col gap-2 pt-2">
              <Link href="/login"><Button className="w-full" data-testid="button-admin-sign-in">Sign in</Button></Link>
              <Button variant="outline" className="w-full" onClick={() => setLocation("/")} data-testid="btn-back-home">Go Home</Button>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (!isAdmin) {
    return (
      <div className="flex items-center justify-center min-h-screen" data-testid="admin-access-denied">
        <Card className="w-96">
          <CardContent className="pt-6 text-center">
            <Shield className="w-16 h-16 mx-auto mb-4 text-red-500" />
            <h2 className="text-xl font-bold mb-2">Access Denied</h2>
            <p className="text-muted-foreground">You need admin privileges to access this page.</p>
            <Button className="mt-4" onClick={() => setLocation("/")} data-testid="btn-back-home">Go Home</Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  const tabs: { id: AdminTab; label: string; icon: any }[] = [
    { id: "dashboard", label: "Overview", icon: LayoutDashboard },
    { id: "organizations", label: "Organizations", icon: Building2 },
    { id: "rentals", label: "Car rental", icon: Car },
    { id: "announcements", label: "Announcements", icon: Megaphone },
    { id: "sos", label: "SOS / Emergency", icon: Siren },
    { id: "reconciliation", label: "Reconciliation", icon: Banknote },
    { id: "pricing", label: "Pricing", icon: DollarSign },
    { id: "users", label: "Users", icon: Users },
    { id: "drivers", label: "Drivers", icon: Car },
    { id: "rides", label: "Rides", icon: MapPin },
    { id: "circuits", label: "Circuits", icon: Route },
    { id: "disputes", label: "Disputes", icon: AlertTriangle },
    { id: "lostfound", label: "Lost & Found", icon: Package },
    { id: "agents", label: "Agents", icon: Brain },
    { id: "research", label: "Research", icon: FlaskConical },
    { id: "payouts", label: "Payouts", icon: Banknote },
    { id: "finances", label: "Finances", icon: DollarSign },
    { id: "ownership", label: "Ownership", icon: Award },
    { id: "profits", label: "Profits", icon: TrendingUp },
    { id: "activity", label: "Activity Log", icon: Activity },
    { id: "analytics", label: "Analytics", icon: BarChart3 },
    { id: "reports", label: "Reports", icon: FileBarChart },
  ];
  // Commercial riders is a new surface, on per deployment (COMMERCIAL_ENABLED).
  const visibleTabs = tabs.filter((t) => (t.id !== "organizations" || flags.commercialEnabled || flags.fleetEnabled) && (t.id !== "rentals" || flags.rentalEnabled));

  return (
    <div className="min-h-screen bg-gray-50" data-testid="admin-dashboard">
      <div className="flex">
        <aside className="w-64 bg-white border-r min-h-screen p-4 hidden md:block" data-testid="admin-sidebar">
          <div className="flex items-center gap-2 mb-6">
            <Button variant="ghost" size="sm" onClick={() => setLocation("/")} data-testid="btn-admin-back">
              <ChevronLeft className="w-4 h-4" />
            </Button>
            <h1 className="text-lg font-bold">PG Ride Admin</h1>
          </div>
          <nav className="space-y-1">
            {visibleTabs.map((tab) => (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm transition-colors ${
                  activeTab === tab.id ? "bg-primary text-primary-foreground" : "hover:bg-gray-100 text-gray-700"
                }`}
                data-testid={`nav-${tab.id}`}
              >
                <tab.icon className="w-4 h-4" />
                <span className="flex-1 text-left">{tab.label}</span>
                {tab.id === "sos" && pendingNav.sos > 0 && (
                  <Badge className="bg-red-600 text-white text-[10px] px-1.5 animate-pulse" data-testid="nav-badge-sos">
                    {pendingNav.sos}
                  </Badge>
                )}
                {tab.id === "reconciliation" && pendingNav.reconciliation > 0 && (
                  <Badge className="bg-red-600 text-white text-[10px] px-1.5" data-testid="nav-badge-reconciliation">
                    {pendingNav.reconciliation}
                  </Badge>
                )}
                {tab.id === "users" && pendingNav.users > 0 && (
                  <Badge className="bg-orange-500 text-white text-[10px] px-1.5" data-testid="nav-badge-users">
                    {pendingNav.users}
                  </Badge>
                )}
                {tab.id === "drivers" && pendingNav.drivers > 0 && (
                  <Badge className="bg-orange-500 text-white text-[10px] px-1.5" data-testid="nav-badge-drivers">
                    {pendingNav.drivers}
                  </Badge>
                )}
              </button>
            ))}
          </nav>
        </aside>

        <div className="md:hidden fixed top-0 left-0 right-0 z-50 bg-white border-b p-2 overflow-x-auto">
          <div className="flex items-center gap-1">
            <Button variant="ghost" size="sm" onClick={() => setLocation("/")} data-testid="btn-admin-back-mobile">
              <ChevronLeft className="w-4 h-4" />
            </Button>
            {visibleTabs.map((tab) => (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`whitespace-nowrap px-3 py-1.5 rounded text-xs font-medium ${
                  activeTab === tab.id ? "bg-primary text-primary-foreground" : "text-gray-600"
                }`}
                data-testid={`nav-mobile-${tab.id}`}
              >
                {tab.label}
                {tab.id === "sos" && pendingNav.sos > 0 && ` (${pendingNav.sos})`}
                {tab.id === "reconciliation" && pendingNav.reconciliation > 0 && ` (${pendingNav.reconciliation})`}
                {tab.id === "users" && pendingNav.users > 0 && ` (${pendingNav.users})`}
                {tab.id === "drivers" && pendingNav.drivers > 0 && ` (${pendingNav.drivers})`}
              </button>
            ))}
          </div>
        </div>

        <main className="flex-1 p-6 md:p-8 mt-12 md:mt-0 max-w-6xl">
          {activeTab === "dashboard" && <DashboardOverview />}
          {activeTab === "organizations" && <OrganizationsPanel />}
          {activeTab === "rentals" && flags.rentalEnabled && <RentalPanel />}
          {activeTab === "announcements" && <AnnouncementsPanel />}
          {activeTab === "sos" && <SosPanel />}
          {activeTab === "reconciliation" && <ReconciliationPanel />}
          {activeTab === "pricing" && <PricingPanel />}
          {activeTab === "users" && <UsersPanel />}
          {activeTab === "drivers" && <DriversPanel />}
          {activeTab === "rides" && <RidesPanel />}
          {activeTab === "circuits" && <CircuitsPanel />}
          {activeTab === "disputes" && <DisputesPanel />}
          {activeTab === "lostfound" && <LostFoundPanel />}
          {activeTab === "agents" && <AgentProposalsPanel />}
          {activeTab === "research" && <ResearchPanel />}
          {activeTab === "payouts" && <PayoutsPanel />}
          {activeTab === "finances" && <FinancesPanel />}
          {activeTab === "ownership" && <OwnershipPanel />}
          {activeTab === "profits" && <ProfitsPanel />}
          {activeTab === "activity" && <ActivityPanel />}
          {activeTab === "analytics" && <AnalyticsPanel />}
          {activeTab === "reports" && <ReportsPanel />}
        </main>
      </div>
    </div>
  );
}

function DashboardOverview() {
  const { data: stats, isLoading } = useQuery<{
    totalUsers: number; totalDrivers: number; onlineDrivers: number;
    activeRides: number; completedRidesToday: number; revenueToday: number;
    revenueThisMonth: number; pendingDisputes: number; totalOwners: number;
  }>({ queryKey: ["/api/admin/dashboard"], ...QUEUE_REFRESH });

  if (isLoading) return <div className="text-center py-12" data-testid="loading-dashboard">Loading dashboard...</div>;

  const cards = [
    { label: "Total Users", value: stats?.totalUsers || 0, icon: Users, color: "text-blue-600" },
    { label: "Total Drivers", value: stats?.totalDrivers || 0, icon: Car, color: "text-green-600" },
    { label: "Online Drivers", value: stats?.onlineDrivers || 0, icon: Activity, color: "text-emerald-600" },
    { label: "Active Rides", value: stats?.activeRides || 0, icon: MapPin, color: "text-orange-600" },
    { label: "Rides Today", value: stats?.completedRidesToday || 0, icon: CheckCircle, color: "text-blue-600" },
    { label: "Revenue Today", value: `$${(stats?.revenueToday || 0).toFixed(2)}`, icon: DollarSign, color: "text-green-700" },
    { label: "Revenue This Month", value: `$${(stats?.revenueThisMonth || 0).toFixed(2)}`, icon: TrendingUp, color: "text-blue-700" },
    { label: "Pending Disputes", value: stats?.pendingDisputes || 0, icon: AlertTriangle, color: "text-red-600" },
    { label: "Driver Owners", value: stats?.totalOwners || 0, icon: Award, color: "text-yellow-600" },
  ];

  return (
    <div data-testid="panel-dashboard">
      <h2 className="text-2xl font-bold mb-6">Dashboard Overview</h2>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {cards.map((card) => (
          <Card key={card.label} data-testid={`stat-${card.label.toLowerCase().replace(/\s+/g, '-')}`}>
            <CardContent className="pt-6">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm text-muted-foreground">{card.label}</p>
                  <p className="text-2xl font-bold mt-1">{card.value}</p>
                </div>
                <card.icon className={`w-8 h-8 ${card.color}`} />
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}

function UsersPanel() {
  const { user: currentUser } = useAuth();
  const { data: users = [], isLoading } = useQuery<any[]>({ queryKey: ["/api/admin/users"], ...QUEUE_REFRESH });
  const { data: pendingUsersAll = [], isLoading: pendingLoading } = useQuery<any[]>({
    queryKey: ["/api/admin/users/pending"],
    ...QUEUE_REFRESH,
  });
  const { toast } = useToast();
  const [showCreateAdmin, setShowCreateAdmin] = useState(false);
  const [newAdmin, setNewAdmin] = useState({ email: '', password: '', firstName: '', lastName: '' });
  const [deleteConfirm, setDeleteConfirm] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState('');

  const isSuperAdmin = currentUser?.isSuperAdmin && currentUser?.email === 'thrynovainsights@gmail.com';

  const updateUser = useMutation({
    mutationFn: async ({ userId, updates }: { userId: string; updates: any }) => {
      await apiRequest("PATCH", `/api/admin/users/${userId}`, updates);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/users"] });
      queryClient.invalidateQueries({ queryKey: ["/api/admin/users/pending"] });
      queryClient.invalidateQueries({ queryKey: ["/api/admin/dashboard"] });
      toast({ title: "User updated" });
    },
    onError: (err: any) => toast({ title: "Update failed", description: err.message, variant: "destructive" }),
  });

  const approveUser = useMutation({
    mutationFn: async (userId: string) => {
      await apiRequest("POST", `/api/admin/users/${userId}/approve`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/users"] });
      queryClient.invalidateQueries({ queryKey: ["/api/admin/users/pending"] });
      toast({ title: "User approved" });
    },
    onError: (err: any) => toast({ title: "Error", description: err.message, variant: "destructive" }),
  });

  // Temporary password shown inline (toasts vanish before it can be copied).
  const [tempPasswords, setTempPasswords] = useState<Record<string, string>>({});
  const resetPassword = useMutation({
    mutationFn: async (userId: string) => {
      const res = await apiRequest("POST", `/api/admin/users/${userId}/reset-password`);
      return res.json() as Promise<{ temporaryPassword: string; email: string | null; firstName: string | null }>;
    },
    onSuccess: (data, userId) => {
      setTempPasswords((prev) => ({ ...prev, [userId]: data.temporaryPassword }));
      toast({ title: "Temporary password set", description: `Send it to ${data.firstName || data.email} — it is shown on their card and unlocks their account.` });
    },
    onError: (err: Error) => toast({ title: "Couldn't reset password", description: err.message, variant: "destructive" }),
  });

  const revokeApproval = useMutation({
    mutationFn: async (userId: string) => {
      await apiRequest("POST", `/api/admin/users/${userId}/revoke-approval`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/users"] });
      queryClient.invalidateQueries({ queryKey: ["/api/admin/users/pending"] });
      toast({ title: "User approval revoked" });
    },
    onError: (err: any) => toast({ title: "Error", description: err.message, variant: "destructive" }),
  });

  const makeAdmin = useMutation({
    mutationFn: async (userId: string) => {
      await apiRequest("POST", `/api/admin/users/${userId}/make-admin`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/users"] });
      toast({ title: "User promoted to admin" });
    },
    onError: (err: any) => toast({ title: "Error", description: err.message, variant: "destructive" }),
  });

  const removeAdmin = useMutation({
    mutationFn: async (userId: string) => {
      await apiRequest("POST", `/api/admin/users/${userId}/remove-admin`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/users"] });
      toast({ title: "Admin demoted" });
    },
    onError: (err: any) => toast({ title: "Error", description: err.message, variant: "destructive" }),
  });

  const deleteUser = useMutation({
    mutationFn: async (userId: string) => {
      await apiRequest("DELETE", `/api/admin/users/${userId}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/users"] });
      queryClient.invalidateQueries({ queryKey: ["/api/admin/users/pending"] });
      queryClient.invalidateQueries({ queryKey: ["/api/admin/dashboard"] });
      setDeleteConfirm(null);
      toast({ title: "User deleted" });
    },
    onError: (err: any) => {
      setDeleteConfirm(null);
      toast({ title: "Error", description: err.message, variant: "destructive" });
    },
  });

  const createAdmin = useMutation({
    mutationFn: async (data: typeof newAdmin) => {
      await apiRequest("POST", "/api/admin/create-admin", data);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/users"] });
      setShowCreateAdmin(false);
      setNewAdmin({ email: '', password: '', firstName: '', lastName: '' });
      toast({ title: "Admin account created" });
    },
    onError: (err: any) => toast({ title: "Error", description: err.message, variant: "destructive" }),
  });

  if (isLoading || pendingLoading) return <div data-testid="loading-users">Loading users...</div>;

  const filteredUsers = users.filter((u: any) => {
    if (!searchTerm) return true;
    const term = searchTerm.toLowerCase();
    return (u.firstName?.toLowerCase().includes(term) || u.lastName?.toLowerCase().includes(term) || u.email?.toLowerCase().includes(term));
  });

  const pendingApproval = pendingUsersAll.filter((u: any) => {
    if (!searchTerm) return true;
    const term = searchTerm.toLowerCase();
    return (u.firstName?.toLowerCase().includes(term) || u.lastName?.toLowerCase().includes(term) || u.email?.toLowerCase().includes(term));
  });
  const approvedUsers = filteredUsers.filter((u: any) => u.isApproved || u.isSuperAdmin);

  return (
    <div data-testid="panel-users">
      <div className="flex items-center justify-between mb-6 flex-wrap gap-3">
        <h2 className="text-2xl font-bold">User Management</h2>
        <div className="flex gap-2">
          {isSuperAdmin && (
            <Dialog open={showCreateAdmin} onOpenChange={setShowCreateAdmin}>
              <DialogTrigger asChild>
                <Button data-testid="btn-create-admin"><UserCheck className="w-4 h-4 mr-2" /> Create Admin</Button>
              </DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>Create Admin Account</DialogTitle>
                </DialogHeader>
                <div className="space-y-3 mt-2">
                  <Input placeholder="First Name" value={newAdmin.firstName} onChange={e => setNewAdmin({...newAdmin, firstName: e.target.value})} data-testid="input-admin-firstname" />
                  <Input placeholder="Last Name" value={newAdmin.lastName} onChange={e => setNewAdmin({...newAdmin, lastName: e.target.value})} data-testid="input-admin-lastname" />
                  <Input placeholder="Email" type="email" value={newAdmin.email} onChange={e => setNewAdmin({...newAdmin, email: e.target.value})} data-testid="input-admin-email" />
                  <Input placeholder="Password (min 8 chars)" type="password" value={newAdmin.password} onChange={e => setNewAdmin({...newAdmin, password: e.target.value})} data-testid="input-admin-password" />
                  <Button className="w-full" onClick={() => createAdmin.mutate(newAdmin)} disabled={createAdmin.isPending} data-testid="btn-submit-create-admin">
                    {createAdmin.isPending ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : null}
                    Create Admin
                  </Button>
                </div>
              </DialogContent>
            </Dialog>
          )}
        </div>
      </div>

      <Input placeholder="Search users by name or email..." value={searchTerm} onChange={e => setSearchTerm(e.target.value)} className="mb-4" data-testid="input-search-users" />

      <Card className="mb-4 border-blue-200 bg-blue-50/80 dark:bg-blue-950/20">
        <CardContent className="pt-4 pb-3 text-sm text-muted-foreground">
          <strong className="text-foreground">New signups always appear here (Users tab)</strong>, not under Drivers.
          Drivers only show in the <strong>Drivers</strong> tab after they log in and submit license, insurance, and vehicle photos.
          Approving an account is the only step a rider needs from you — there is no email verification.
        </CardContent>
      </Card>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-6">
        <Card className="border-orange-200 bg-orange-50 dark:bg-orange-950/20">
          <CardContent className="pt-4 pb-3 text-center">
            <Clock className="w-6 h-6 mx-auto mb-1 text-orange-500" />
            <p className="text-2xl font-bold text-orange-600" data-testid="count-pending">{pendingUsersAll.length}</p>
            <p className="text-xs text-muted-foreground">Pending</p>
          </CardContent>
        </Card>
        <Card className="border-green-200 bg-green-50 dark:bg-green-950/20">
          <CardContent className="pt-4 pb-3 text-center">
            <CheckCircle className="w-6 h-6 mx-auto mb-1 text-green-500" />
            <p className="text-2xl font-bold text-green-600" data-testid="count-approved">{users.filter((u: any) => (u.isApproved || u.isSuperAdmin) && !u.isSuspended).length}</p>
            <p className="text-xs text-muted-foreground">Active</p>
          </CardContent>
        </Card>
        <Card className="border-blue-200 bg-blue-50 dark:bg-blue-950/20">
          <CardContent className="pt-4 pb-3 text-center">
            <Car className="w-6 h-6 mx-auto mb-1 text-blue-500" />
            <p className="text-2xl font-bold text-blue-600" data-testid="count-drivers">{users.filter((u: any) => u.isDriver).length}</p>
            <p className="text-xs text-muted-foreground">Drivers</p>
          </CardContent>
        </Card>
        <Card className="border-red-200 bg-red-50 dark:bg-red-950/20">
          <CardContent className="pt-4 pb-3 text-center">
            <Ban className="w-6 h-6 mx-auto mb-1 text-red-500" />
            <p className="text-2xl font-bold text-red-600" data-testid="count-suspended">{users.filter((u: any) => u.isSuspended).length}</p>
            <p className="text-xs text-muted-foreground">Suspended</p>
          </CardContent>
        </Card>
      </div>

      {pendingApproval.length > 0 && (
        <>
          <h3 className="text-lg font-semibold mb-3 text-orange-600 flex items-center gap-2"><Clock className="w-5 h-5" /> Pending Approval ({pendingApproval.length})</h3>
          <div className="space-y-3 mb-6">
            {pendingApproval.map((u: any) => (
              <Card key={u.id} className="border-l-4 border-l-orange-400 border-orange-200" data-testid={`user-card-${u.id}`}>
                <CardContent className="pt-4 flex items-center justify-between flex-wrap gap-2">
                  <div className="flex items-center gap-3 flex-1 min-w-[200px]">
                    <div className="w-10 h-10 rounded-full bg-orange-100 dark:bg-orange-900/30 flex items-center justify-center shrink-0">
                      <span className="text-orange-600 font-bold text-sm">{u.firstName?.[0]}{u.lastName?.[0]}</span>
                    </div>
                    <div>
                      <p className="font-semibold" data-testid={`user-name-${u.id}`}>{u.firstName} {u.lastName}</p>
                      <p className="text-sm text-muted-foreground">{u.email}</p>
                      {u.phone ? <p className="text-xs text-muted-foreground">{u.phone}</p> : <p className="text-xs text-amber-700" data-testid={`text-no-phone-${u.id}`}>No phone on file</p>}
                      <div className="flex gap-1 mt-1">
                        <Badge className="bg-orange-500 text-white text-xs" data-testid={`status-pending-${u.id}`}>
                          <Clock className="w-3 h-3 mr-1" /> Pending
                        </Badge>
                        {u.isDriver ? (
                          <Badge className="bg-blue-500 text-white text-xs" data-testid={`role-driver-${u.id}`}>
                            <Car className="w-3 h-3 mr-1" /> Driver
                          </Badge>
                        ) : (
                          <Badge variant="outline" className="text-xs" data-testid={`role-rider-${u.id}`}>
                            <MapPin className="w-3 h-3 mr-1" /> Rider
                          </Badge>
                        )}
                      </div>
                    </div>
                  </div>
                  <div className="flex gap-2 flex-wrap">
                    <Button size="sm" className="bg-green-600 hover:bg-green-700" onClick={() => approveUser.mutate(u.id)} data-testid={`btn-approve-user-${u.id}`}>
                      <CheckCircle className="w-3 h-3 mr-1" /> Approve
                    </Button>
                    {deleteConfirm === u.id ? (
                      <div className="flex gap-1">
                        <Button size="sm" variant="destructive" onClick={() => deleteUser.mutate(u.id)} data-testid={`btn-confirm-delete-${u.id}`}>Confirm</Button>
                        <Button size="sm" variant="outline" onClick={() => setDeleteConfirm(null)} data-testid={`btn-cancel-delete-${u.id}`}>Cancel</Button>
                      </div>
                    ) : (
                      <Button size="sm" variant="destructive" onClick={() => setDeleteConfirm(u.id)} data-testid={`btn-delete-user-${u.id}`}>
                        <XCircle className="w-3 h-3 mr-1" /> Delete account
                      </Button>
                    )}
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </>
      )}

      <h3 className="text-lg font-semibold mb-3 flex items-center gap-2"><CheckCircle className="w-5 h-5 text-green-600" /> Active Users ({approvedUsers.length})</h3>
      <div className="space-y-3">
        {approvedUsers.map((u: any) => (
          <Card key={u.id} className={`border-l-4 ${u.isSuspended ? 'border-l-red-400' : u.isSuperAdmin ? 'border-l-blue-400' : u.isAdmin ? 'border-l-indigo-400' : u.isDriver ? 'border-l-blue-400' : 'border-l-green-400'}`} data-testid={`user-card-${u.id}`}>
            <CardContent className="pt-4 flex items-center justify-between flex-wrap gap-2">
              <div className="flex items-center gap-3 flex-1 min-w-[200px]">
                <div className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${u.isSuspended ? 'bg-red-100 dark:bg-red-900/30' : u.isSuperAdmin ? 'bg-blue-100 dark:bg-blue-900/30' : u.isAdmin ? 'bg-indigo-100 dark:bg-indigo-900/30' : u.isDriver ? 'bg-blue-100 dark:bg-blue-900/30' : 'bg-green-100 dark:bg-green-900/30'}`}>
                  <span className={`font-bold text-sm ${u.isSuspended ? 'text-red-600' : u.isSuperAdmin ? 'text-blue-600' : u.isAdmin ? 'text-indigo-600' : u.isDriver ? 'text-blue-600' : 'text-green-600'}`}>{u.firstName?.[0]}{u.lastName?.[0]}</span>
                </div>
                <div>
                  <p className="font-semibold" data-testid={`user-name-${u.id}`}>{u.firstName} {u.lastName}</p>
                  <p className="text-sm text-muted-foreground">{u.email}</p>
                  {u.phone ? <p className="text-xs text-muted-foreground">{u.phone}</p> : <p className="text-xs text-amber-700" data-testid={`text-no-phone-${u.id}`}>No phone on file</p>}
                  <div className="flex gap-1 mt-1 flex-wrap">
                    {u.isSuperAdmin && (
                      <Badge className="bg-blue-600 text-white text-xs" data-testid={`role-superadmin-${u.id}`}>
                        <Shield className="w-3 h-3 mr-1" /> Super Admin
                      </Badge>
                    )}
                    {u.isAdmin && !u.isSuperAdmin && (
                      <Badge className="bg-indigo-600 text-white text-xs" data-testid={`role-admin-${u.id}`}>
                        <Shield className="w-3 h-3 mr-1" /> Admin
                      </Badge>
                    )}
                    {u.isDriver ? (
                      <Badge className="bg-blue-500 text-white text-xs" data-testid={`role-driver-${u.id}`}>
                        <Car className="w-3 h-3 mr-1" /> Driver
                      </Badge>
                    ) : !u.isAdmin && !u.isSuperAdmin ? (
                      <Badge variant="outline" className="text-xs" data-testid={`role-rider-${u.id}`}>
                        <MapPin className="w-3 h-3 mr-1" /> Rider
                      </Badge>
                    ) : null}
                    {u.isSuspended && (
                      <Badge variant="destructive" className="text-xs" data-testid={`status-suspended-${u.id}`}>
                        <Ban className="w-3 h-3 mr-1" /> Suspended
                      </Badge>
                    )}
                    {u.isApproved && !u.isSuspended && (
                      <Badge className="bg-green-500 text-white text-xs" data-testid={`status-active-${u.id}`}>
                        <CheckCircle className="w-3 h-3 mr-1" /> Active
                      </Badge>
                    )}
                  </div>
                </div>
              </div>
              <div className="flex gap-2 flex-wrap">
                {!u.isSuperAdmin && (
                  <>
                    {isSuperAdmin && (
                      <Button size="sm" variant={u.isAdmin ? "destructive" : "outline"}
                        onClick={() => u.isAdmin ? removeAdmin.mutate(u.id) : makeAdmin.mutate(u.id)}
                        data-testid={`btn-toggle-admin-${u.id}`}
                      >
                        {u.isAdmin ? "Remove Admin" : "Make Admin"}
                      </Button>
                    )}
                    {u.isApproved && (
                      <Button size="sm" variant="outline"
                        onClick={() => revokeApproval.mutate(u.id)}
                        data-testid={`btn-revoke-approval-${u.id}`}
                      >
                        Revoke Approval
                      </Button>
                    )}
                    <Button size="sm" variant="outline"
                      onClick={() => resetPassword.mutate(u.id)}
                      disabled={resetPassword.isPending}
                      title="Sets a temporary password and unlocks the account. Text it to the rider."
                      data-testid={`btn-reset-password-${u.id}`}
                    >
                      Reset password
                    </Button>
                    {tempPasswords[u.id] && (
                      <div className="w-full rounded-md border border-green-300 bg-green-50 p-2 text-sm" data-testid={`text-temp-password-${u.id}`}>
                        Temporary password: <code className="font-semibold select-all">{tempPasswords[u.id]}</code>
                        <span className="block text-xs text-muted-foreground">Text this to {u.firstName || "the rider"}. Their old password no longer works; the lockout is cleared.</span>
                      </div>
                    )}
                    <Button size="sm" variant={u.isSuspended ? "default" : "destructive"}
                      onClick={() => updateUser.mutate({ userId: u.id, updates: { isSuspended: !u.isSuspended } })}
                      data-testid={`btn-toggle-suspend-${u.id}`}
                    >
                      {u.isSuspended ? "Unsuspend" : "Suspend"}
                    </Button>
                    {deleteConfirm === u.id ? (
                      <div className="flex gap-1">
                        <Button size="sm" variant="destructive" onClick={() => deleteUser.mutate(u.id)} data-testid={`btn-confirm-delete-${u.id}`}>Confirm Delete</Button>
                        <Button size="sm" variant="outline" onClick={() => setDeleteConfirm(null)} data-testid={`btn-cancel-delete-${u.id}`}>Cancel</Button>
                      </div>
                    ) : (
                      <Button size="sm" variant="destructive" onClick={() => setDeleteConfirm(u.id)} data-testid={`btn-delete-user-${u.id}`}>
                        <XCircle className="w-3 h-3 mr-1" /> Delete
                      </Button>
                    )}
                  </>
                )}
              </div>
            </CardContent>
          </Card>
        ))}
        {approvedUsers.length === 0 && <p className="text-muted-foreground text-center py-8">No approved users found.</p>}
      </div>
    </div>
  );
}

function DriversPanel() {
  const { data: drivers = [], isLoading } = useQuery<any[]>({ queryKey: ["/api/admin/drivers"], ...QUEUE_REFRESH });
  const { toast } = useToast();
  const [deleteConfirm, setDeleteConfirm] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState('');

  const updateDriver = useMutation({
    mutationFn: async ({ userId, updates }: { userId: string; updates: any }) => {
      await apiRequest("PATCH", `/api/admin/drivers/${userId}`, updates);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/drivers"] });
      queryClient.invalidateQueries({ queryKey: ["/api/admin/dashboard"] });
      queryClient.invalidateQueries({ queryKey: ["/api/admin/users"] });
      toast({ title: "Driver updated" });
    },
    // Surface the real server error (e.g. R-M2 "Cannot approve: missing
    // license image, insurance image, vehicle photos") so the admin sees
    // why the button "didn't work" instead of nothing happening.
    onError: (err: any) => toast({ title: "Update failed", description: err.message, variant: "destructive" }),
  });

  const deleteDriverProfile = useMutation({
    mutationFn: async (userId: string) => {
      await apiRequest("DELETE", `/api/admin/drivers/${userId}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/drivers"] });
      queryClient.invalidateQueries({ queryKey: ["/api/admin/dashboard"] });
      queryClient.invalidateQueries({ queryKey: ["/api/admin/users"] });
      setDeleteConfirm(null);
      toast({ title: "Driver profile deleted", description: "The driver profile and associated data have been removed. The user account still exists." });
    },
    onError: (err: any) => {
      setDeleteConfirm(null);
      toast({ title: "Error", description: err.message, variant: "destructive" });
    },
  });

  if (isLoading) return <div data-testid="loading-drivers">Loading drivers...</div>;

  const pendingDrivers = drivers.filter((d: any) => !d.approvalStatus || d.approvalStatus === 'pending');
  const backgroundCheckDrivers = drivers.filter((d: any) => d.approvalStatus === 'background_check_pending');
  const rejectedDrivers = drivers.filter((d: any) => d.approvalStatus === 'rejected');
  const approvedDrivers = drivers.filter((d: any) => d.approvalStatus === 'approved');

  const searchFilter = (d: any) => {
    if (!searchTerm) return true;
    const term = searchTerm.toLowerCase();
    return (d.user?.firstName?.toLowerCase().includes(term) || d.user?.lastName?.toLowerCase().includes(term) || d.user?.email?.toLowerCase().includes(term));
  };

  const filteredPending = pendingDrivers.filter(searchFilter);
  const filteredBackgroundCheck = backgroundCheckDrivers.filter(searchFilter);
  const filteredRejected = rejectedDrivers.filter(searchFilter);
  const filteredApproved = approvedDrivers.filter(searchFilter);

  return (
    <div data-testid="panel-drivers">
      <div className="flex items-center justify-between mb-6 flex-wrap gap-3">
        <h2 className="text-2xl font-bold">Driver Management</h2>
        <div className="flex items-center gap-2">
          <Badge variant="outline" className="text-sm">{drivers.length} total</Badge>
          <Badge className="bg-orange-500 text-white text-sm">{pendingDrivers.length} pending</Badge>
          {backgroundCheckDrivers.length > 0 && (
            <Badge className="bg-blue-600 text-white text-sm">{backgroundCheckDrivers.length} background check</Badge>
          )}
          <Badge className="bg-green-500 text-white text-sm">{approvedDrivers.length} approved</Badge>
        </div>
      </div>

      <div className="mb-4">
        <Input
          placeholder="Search drivers by name or email..."
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
          data-testid="input-search-drivers"
        />
      </div>

      {filteredPending.length > 0 && (
        <>
          <h3 className="text-lg font-semibold mb-3 flex items-center gap-2">
            <Clock className="w-5 h-5 text-orange-500" /> Pending Approval ({filteredPending.length})
          </h3>
          <div className="space-y-3 mb-6">
            {filteredPending.map((d: any) => (
              <Card key={d.id} className="border-l-4 border-l-orange-400" data-testid={`driver-card-${d.id}`}>
                <CardContent className="pt-4">
                  <div className="flex items-start justify-between flex-wrap gap-3">
                    <div className="flex-1 min-w-[200px]">
                      <p className="font-semibold" data-testid={`driver-name-${d.id}`}>{d.user?.firstName} {d.user?.lastName}</p>
                      <p className="text-sm text-muted-foreground">{d.user?.email}</p>
                      <p className="text-xs text-muted-foreground">{d.user?.phone}</p>
                      <div className="flex flex-wrap gap-1 mt-2">
                        {d.isOnline && <Badge className="bg-green-500 text-white">Online</Badge>}
                        <Badge className="bg-orange-500 text-white">Pending</Badge>
                        {d.licenseNumber && <Badge variant="outline">License: {d.licenseNumber}</Badge>}
                      </div>
                      {d.currentLocation && (
                        <p className="text-xs text-muted-foreground mt-1">
                          Location: {(d.currentLocation as any)?.lat?.toFixed(4)}, {(d.currentLocation as any)?.lng?.toFixed(4)}
                        </p>
                      )}
                      <p className="text-xs text-muted-foreground mt-1">
                        Registered: {new Date(d.createdAt).toLocaleDateString()}
                      </p>
                      {/* Submitted documents — the whole point of the review.
                          Thumbnails open full-size in a new tab (admin session
                          authorizes the object URLs). */}
                      <div className="mt-2">
                        <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1">Documents</p>
                        {(d.licenseImageUrl || d.insuranceImageUrl || (Array.isArray(d.vehiclePhotoUrls) && d.vehiclePhotoUrls.length > 0)) ? (
                          <div className="flex flex-wrap gap-2">
                            {d.licenseImageUrl && (
                              <a href={d.licenseImageUrl} target="_blank" rel="noreferrer" className="block" data-testid={`doc-license-${d.id}`}>
                                <img src={d.licenseImageUrl} alt="License" className="h-16 w-24 object-cover rounded border" />
                                <span className="block text-[10px] text-center text-muted-foreground">License</span>
                              </a>
                            )}
                            {d.insuranceImageUrl && (
                              <a href={d.insuranceImageUrl} target="_blank" rel="noreferrer" className="block" data-testid={`doc-insurance-${d.id}`}>
                                <img src={d.insuranceImageUrl} alt="Insurance" className="h-16 w-24 object-cover rounded border" />
                                <span className="block text-[10px] text-center text-muted-foreground">Insurance</span>
                              </a>
                            )}
                            {Array.isArray(d.vehiclePhotoUrls) && d.vehiclePhotoUrls.map((url: string, i: number) => (
                              <a key={url} href={url} target="_blank" rel="noreferrer" className="block" data-testid={`doc-vehicle-${d.id}-${i}`}>
                                <img src={url} alt={`Vehicle ${i + 1}`} className="h-16 w-24 object-cover rounded border" />
                                <span className="block text-[10px] text-center text-muted-foreground">Vehicle {i + 1}</span>
                              </a>
                            ))}
                          </div>
                        ) : (
                          <p className="text-xs text-orange-600" data-testid={`doc-missing-${d.id}`}>
                            No documents uploaded yet — approval will be blocked until license, insurance, and vehicle are on file.
                          </p>
                        )}
                      </div>
                    </div>
                    <div className="flex flex-col gap-2">
                      <Button size="sm" className="bg-green-600 hover:bg-green-700" onClick={() => updateDriver.mutate({ userId: d.userId, updates: { approvalStatus: "approved", isVerifiedNeighbor: true } })}
                        data-testid={`btn-approve-driver-${d.id}`}
                      >
                        <CheckCircle className="w-3 h-3 mr-1" /> Approve
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => updateDriver.mutate({ userId: d.userId, updates: { approvalStatus: "rejected" } })}
                        data-testid={`btn-reject-driver-${d.id}`}
                      >
                        <XCircle className="w-3 h-3 mr-1" /> Reject
                      </Button>
                      {deleteConfirm === d.id ? (
                        <div className="flex gap-1">
                          <Button size="sm" variant="destructive" onClick={() => deleteDriverProfile.mutate(d.userId)} data-testid={`btn-confirm-delete-driver-${d.id}`}>Confirm</Button>
                          <Button size="sm" variant="outline" onClick={() => setDeleteConfirm(null)} data-testid={`btn-cancel-delete-driver-${d.id}`}>Cancel</Button>
                        </div>
                      ) : (
                        <Button size="sm" variant="destructive" onClick={() => setDeleteConfirm(d.id)} data-testid={`btn-delete-driver-${d.id}`}>
                          <Trash2 className="w-3 h-3 mr-1" /> Delete Profile
                        </Button>
                      )}
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </>
      )}

      {filteredBackgroundCheck.length > 0 && (
        <>
          <h3 className="text-lg font-semibold mb-3 flex items-center gap-2">
            <Shield className="w-5 h-5 text-blue-600" /> Background check in progress ({filteredBackgroundCheck.length})
          </h3>
          <p className="text-sm text-muted-foreground mb-3">
            These drivers are waiting on Checkr or manual follow-up. They no longer appear under Pending — watch this section until approved or rejected.
          </p>
          <p className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-3 mb-3">
            Only mark approved after Checkr clearance or documented manual review. Premature approval lets drivers go online before background check completes.
          </p>
          <div className="space-y-3 mb-6">
            {filteredBackgroundCheck.map((d: any) => (
              <Card key={d.id} className="border-l-4 border-l-blue-500" data-testid={`driver-bgcheck-${d.id}`}>
                <CardContent className="pt-4 flex items-center justify-between flex-wrap gap-2">
                  <div>
                    <p className="font-semibold">{d.user?.firstName} {d.user?.lastName}</p>
                    <p className="text-sm text-muted-foreground">{d.user?.email}</p>
                    <Badge className="bg-blue-600 text-white mt-1">Background check</Badge>
                  </div>
                  <Button size="sm" className="bg-green-600" onClick={() => updateDriver.mutate({ userId: d.userId, updates: { approvalStatus: "approved", isVerifiedNeighbor: true } })}>
                    Mark approved
                  </Button>
                </CardContent>
              </Card>
            ))}
          </div>
        </>
      )}

      {filteredRejected.length > 0 && (
        <>
          <h3 className="text-lg font-semibold mb-3 flex items-center gap-2">
            <XCircle className="w-5 h-5 text-red-500" /> Rejected Drivers ({filteredRejected.length})
          </h3>
          <div className="space-y-3 mb-6">
            {filteredRejected.map((d: any) => (
              <Card key={d.id} className="border-l-4 border-l-red-400" data-testid={`driver-card-${d.id}`}>
                <CardContent className="pt-4">
                  <div className="flex items-start justify-between flex-wrap gap-3">
                    <div className="flex-1 min-w-[200px]">
                      <p className="font-semibold" data-testid={`driver-name-${d.id}`}>{d.user?.firstName} {d.user?.lastName}</p>
                      <p className="text-sm text-muted-foreground">{d.user?.email}</p>
                      <div className="flex flex-wrap gap-1 mt-2">
                        <Badge variant="destructive">Rejected</Badge>
                      </div>
                      <p className="text-xs text-muted-foreground mt-1">
                        Registered: {new Date(d.createdAt).toLocaleDateString()}
                      </p>
                    </div>
                    <div className="flex flex-col gap-2">
                      <Button size="sm" className="bg-green-600 hover:bg-green-700" onClick={() => updateDriver.mutate({ userId: d.userId, updates: { approvalStatus: "approved", isVerifiedNeighbor: true } })}
                        data-testid={`btn-approve-driver-${d.id}`}
                      >
                        <CheckCircle className="w-3 h-3 mr-1" /> Approve
                      </Button>
                      {deleteConfirm === d.id ? (
                        <div className="flex gap-1">
                          <Button size="sm" variant="destructive" onClick={() => deleteDriverProfile.mutate(d.userId)} data-testid={`btn-confirm-delete-driver-${d.id}`}>Confirm</Button>
                          <Button size="sm" variant="outline" onClick={() => setDeleteConfirm(null)} data-testid={`btn-cancel-delete-driver-${d.id}`}>Cancel</Button>
                        </div>
                      ) : (
                        <Button size="sm" variant="destructive" onClick={() => setDeleteConfirm(d.id)} data-testid={`btn-delete-driver-${d.id}`}>
                          <Trash2 className="w-3 h-3 mr-1" /> Delete Profile
                        </Button>
                      )}
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </>
      )}

      <h3 className="text-lg font-semibold mb-3 flex items-center gap-2">
        <CheckCircle className="w-5 h-5 text-green-600" /> Approved Drivers ({filteredApproved.length})
      </h3>
      <div className="space-y-3">
        {filteredApproved.map((d: any) => (
          <Card key={d.id} className={`border-l-4 ${d.isSuspended ? 'border-l-red-400' : 'border-l-green-400'}`} data-testid={`driver-card-${d.id}`}>
            <CardContent className="pt-4">
              <div className="flex items-start justify-between flex-wrap gap-3">
                <div className="flex-1 min-w-[200px]">
                  <p className="font-semibold" data-testid={`driver-name-${d.id}`}>{d.user?.firstName} {d.user?.lastName}</p>
                  <p className="text-sm text-muted-foreground">{d.user?.email}</p>
                  <p className="text-xs text-muted-foreground">{d.user?.phone}</p>
                  <div className="flex flex-wrap gap-1 mt-2">
                    {d.isOnline && <Badge className="bg-green-500 text-white">Online</Badge>}
                    {d.isVerifiedNeighbor && <Badge className="bg-blue-500 text-white">Verified Neighbor</Badge>}
                    {d.isSuspended && <Badge variant="destructive">Suspended</Badge>}
                    <Badge className="bg-green-500 text-white">Approved</Badge>
                    {d.licenseNumber && <Badge variant="outline">License: {d.licenseNumber}</Badge>}
                  </div>
                  <DriverBadges userId={d.userId} badges={d.badges} />
                  {d.vehicles?.length > 0 && (
                    <div className="mt-2 text-xs text-muted-foreground">
                      {d.vehicles.map((v: any) => (
                        <span key={v.id} className="mr-2">
                          {v.year} {v.make} {v.model} ({v.licensePlate})
                        </span>
                      ))}
                    </div>
                  )}
                  {d.currentLocation && (
                    <p className="text-xs text-muted-foreground mt-1">
                      Location: {(d.currentLocation as any)?.lat?.toFixed(4)}, {(d.currentLocation as any)?.lng?.toFixed(4)}
                    </p>
                  )}
                  <p className="text-xs text-muted-foreground mt-1">
                    Registered: {new Date(d.createdAt).toLocaleDateString()}
                  </p>
                </div>
                <div className="flex flex-col gap-2">
                  {!d.isSuspended && (
                    <Button size="sm" variant="destructive"
                      onClick={() => updateDriver.mutate({ userId: d.userId, updates: { isSuspended: true } })}
                      data-testid={`btn-suspend-driver-${d.id}`}
                    >
                      <Ban className="w-3 h-3 mr-1" /> Suspend
                    </Button>
                  )}
                  {d.isSuspended && (
                    <Button size="sm" variant="outline"
                      onClick={() => updateDriver.mutate({ userId: d.userId, updates: { isSuspended: false } })}
                      data-testid={`btn-unsuspend-driver-${d.id}`}
                    >
                      <UserCheck className="w-3 h-3 mr-1" /> Unsuspend
                    </Button>
                  )}
                  {!d.isVerifiedNeighbor && (
                    <Button size="sm" variant="outline"
                      onClick={() => updateDriver.mutate({ userId: d.userId, updates: { isVerifiedNeighbor: true } })}
                      data-testid={`btn-verify-driver-${d.id}`}
                    >
                      <Shield className="w-3 h-3 mr-1" /> Verify
                    </Button>
                  )}
                  {deleteConfirm === d.id ? (
                    <div className="flex gap-1">
                      <Button size="sm" variant="destructive" onClick={() => deleteDriverProfile.mutate(d.userId)} data-testid={`btn-confirm-delete-driver-${d.id}`}>Confirm</Button>
                      <Button size="sm" variant="outline" onClick={() => setDeleteConfirm(null)} data-testid={`btn-cancel-delete-driver-${d.id}`}>Cancel</Button>
                    </div>
                  ) : (
                    <Button size="sm" variant="destructive" onClick={() => setDeleteConfirm(d.id)} data-testid={`btn-delete-driver-${d.id}`}>
                      <Trash2 className="w-3 h-3 mr-1" /> Delete Profile
                    </Button>
                  )}
                </div>
              </div>
            </CardContent>
          </Card>
        ))}
        {filteredApproved.length === 0 && <p className="text-muted-foreground text-center py-8">No approved drivers found.</p>}
      </div>
    </div>
  );
}

function RidesPanel() {
  const { data: allRides = [], isLoading } = useQuery<any[]>({ queryKey: ["/api/admin/rides"] });

  if (isLoading) return <div data-testid="loading-rides">Loading rides...</div>;

  return (
    <div data-testid="panel-rides">
      <h2 className="text-2xl font-bold mb-6">Ride Management</h2>
      <div className="space-y-3">
        {allRides.map((ride: any) => (
          <Card key={ride.id} data-testid={`ride-card-${ride.id}`}>
            <CardContent className="pt-4">
              <div className="flex items-start justify-between flex-wrap gap-2">
                <div className="flex-1 min-w-[200px]">
                  <div className="flex items-center gap-2">
                    <Badge variant={ride.status === "completed" ? "default" : ride.status === "cancelled" ? "destructive" : "secondary"}>
                      {ride.status}
                    </Badge>
                    <Badge variant="outline">{ride.paymentMethod || "N/A"}</Badge>
                    <Badge variant="outline">{ride.paymentStatus || "N/A"}</Badge>
                  </div>
                  <div className="mt-2 text-sm">
                    <p><span className="font-medium">From:</span> {typeof ride.pickupLocation === 'object' ? `${ride.pickupLocation.lat?.toFixed(4)}, ${ride.pickupLocation.lng?.toFixed(4)}` : ride.pickupLocation}</p>
                    <p><span className="font-medium">To:</span> {typeof ride.destinationLocation === 'object' ? `${ride.destinationLocation.lat?.toFixed(4)}, ${ride.destinationLocation.lng?.toFixed(4)}` : ride.destinationLocation}</p>
                  </div>
                  <div className="mt-1 text-xs text-muted-foreground">
                    <span>Est: ${ride.estimatedFare}</span>
                    {ride.actualFare && <span className="ml-3">Actual: ${ride.actualFare}</span>}
                    {ride.tipAmount && <span className="ml-3">Tip: ${ride.tipAmount}</span>}
                  </div>
                  <p className="text-xs text-muted-foreground mt-1">
                    Created: {new Date(ride.createdAt).toLocaleString()}
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>
        ))}
        {allRides.length === 0 && <p className="text-muted-foreground text-center py-8">No rides found.</p>}
      </div>
    </div>
  );
}

function PayoutsPanel() {
  const { data: allPayouts = [], isLoading } = useQuery<any[]>({ queryKey: ["/api/admin/payout-requests"] });
  const { toast } = useToast();
  const [noteMap, setNoteMap] = useState<Record<string, string>>({});

  const updatePayout = useMutation({
    mutationFn: async ({ id, status, adminNote }: { id: string; status: string; adminNote?: string }) => {
      const res = await apiRequest("PATCH", `/api/admin/payout-requests/${id}`, { status, adminNote });
      return res.json();
    },
    onSuccess: (_, vars) => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/payout-requests"] });
      toast({ title: `Payout marked as ${vars.status}` });
    },
    // The server names why a move was refused (a paid or rejected payout
    // never changes; code review 2026-10-06), so say it, and show where the
    // request really stands.
    onError: (err: any) => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/payout-requests"] });
      toast({ title: "Failed to update payout", description: err?.message, variant: "destructive" });
    },
  });

  const STATUS_COLOR: Record<string, string> = {
    pending:    "bg-yellow-100 text-yellow-800",
    processing: "bg-blue-100 text-blue-800",
    paid:       "bg-green-100 text-green-800",
    rejected:   "bg-red-100 text-red-800",
  };

  const pending = allPayouts.filter((p: any) => p.status === "pending");
  const other   = allPayouts.filter((p: any) => p.status !== "pending");

  if (isLoading) return <div data-testid="loading-payouts">Loading payouts...</div>;

  return (
    <div data-testid="panel-payouts" className="space-y-6">
      <div className="flex items-center justify-between">
        <h2 className="text-2xl font-bold">Driver Payout Requests</h2>
        <Badge className="bg-yellow-100 text-yellow-800 text-sm px-3 py-1">
          {pending.length} pending
        </Badge>
      </div>

      {allPayouts.length === 0 && (
        <p className="text-muted-foreground text-center py-12">No payout requests yet.</p>
      )}

      {pending.length > 0 && (
        <div className="space-y-3">
          <h3 className="font-semibold text-lg">Pending</h3>
          {pending.map((req: any) => (
            <Card key={req.id} className="border-yellow-200" data-testid={`payout-card-${req.id}`}>
              <CardContent className="pt-4 space-y-3">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <div>
                    <p className="font-semibold text-lg text-green-700">${parseFloat(req.amount).toFixed(2)}</p>
                    <p className="text-sm text-muted-foreground">{req.driverName} — {req.driverEmail}</p>
                    <p className="text-sm capitalize">{req.payoutMethod}: <span className="font-medium">{req.payoutDetails}</span></p>
                    <p className="text-xs text-muted-foreground">
                      {req.createdAt ? format(new Date(req.createdAt), "MMM d, yyyy 'at' h:mm a") : ""}
                    </p>
                  </div>
                  <Badge className={STATUS_COLOR[req.status]}>{req.status}</Badge>
                </div>
                <div className="flex flex-col gap-2">
                  <Input
                    placeholder="Admin note (optional)"
                    value={noteMap[req.id] || ""}
                    onChange={(e) => setNoteMap((m) => ({ ...m, [req.id]: e.target.value }))}
                    data-testid={`input-payout-note-${req.id}`}
                  />
                  <div className="flex gap-2 flex-wrap">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => updatePayout.mutate({ id: req.id, status: "processing", adminNote: noteMap[req.id] })}
                      disabled={updatePayout.isPending}
                      data-testid={`btn-processing-${req.id}`}
                    >
                      <Clock className="w-4 h-4 mr-1" /> Mark Processing
                    </Button>
                    <Button
                      size="sm"
                      className="bg-green-600 hover:bg-green-700 text-white"
                      onClick={() => updatePayout.mutate({ id: req.id, status: "paid", adminNote: noteMap[req.id] })}
                      disabled={updatePayout.isPending}
                      data-testid={`btn-paid-${req.id}`}
                    >
                      <CheckCircle className="w-4 h-4 mr-1" /> Mark Paid
                    </Button>
                    <Button
                      size="sm"
                      variant="destructive"
                      onClick={() => updatePayout.mutate({ id: req.id, status: "rejected", adminNote: noteMap[req.id] })}
                      disabled={updatePayout.isPending}
                      data-testid={`btn-reject-${req.id}`}
                    >
                      <XCircle className="w-4 h-4 mr-1" /> Reject
                    </Button>
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {other.length > 0 && (
        <div className="space-y-3">
          <h3 className="font-semibold text-lg text-muted-foreground">History</h3>
          {other.map((req: any) => (
            <Card key={req.id} className="opacity-80" data-testid={`payout-history-admin-${req.id}`}>
              <CardContent className="pt-4">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <div>
                    <p className="font-semibold text-green-700">${parseFloat(req.amount).toFixed(2)}</p>
                    <p className="text-sm text-muted-foreground">{req.driverName} — {req.driverEmail}</p>
                    <p className="text-sm capitalize">{req.payoutMethod}: {req.payoutDetails}</p>
                    {req.adminNote && <p className="text-xs italic text-muted-foreground">Note: {req.adminNote}</p>}
                    <p className="text-xs text-muted-foreground">
                      {req.createdAt ? format(new Date(req.createdAt), "MMM d, yyyy") : ""}
                    </p>
                  </div>
                  <Badge className={STATUS_COLOR[req.status] || ""}>{req.status}</Badge>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

function PricingPanel() {
  const { toast } = useToast();
  const { data, isLoading } = useQuery<{ card: any; rates: any }>({ queryKey: ["/api/admin/rate-card"] });
  const [form, setForm] = useState<Record<string, string>>({});
  const [seeded, setSeeded] = useState(false);
  const rates = data?.rates;

  // Seed the form from the current rate once, when it first loads.
  useEffect(() => {
    if (rates && !seeded) {
      setSeeded(true);
      setForm({
        baseFare: String(rates.baseFare ?? ""),
        perMileRate: String(rates.perMileRate ?? ""),
        perMinuteRate: String(rates.perMinuteRate ?? ""),
        minimumFare: String(rates.minimumFare ?? ""),
        surgeAdjustment: String(rates.surgeAdjustment ?? ""),
        xlMultiplier: String(rates.xlMultiplier ?? "1.5"),
        suvMultiplier: String(rates.suvMultiplier ?? "1.8"),
      });
    }
  }, [rates, seeded]);

  const save = useMutation({
    mutationFn: async (body: Record<string, string>) => {
      const res = await apiRequest("PUT", "/api/admin/rate-card", body);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/rate-card"] });
      toast({ title: "Fares updated", description: "The new rate applies to every ride from now on." });
    },
    onError: (err: Error) => toast({ title: "Update failed", description: err.message, variant: "destructive" }),
  });

  const fields: { key: string; label: string; hint: string; step: string }[] = [
    { key: "baseFare", label: "Base fare ($)", hint: "Flat amount every ride starts at", step: "0.01" },
    { key: "perMileRate", label: "Per mile ($)", hint: "Charged for each mile travelled", step: "0.01" },
    { key: "perMinuteRate", label: "Per minute ($)", hint: "Charged for each minute of the trip", step: "0.01" },
    { key: "minimumFare", label: "Minimum fare ($)", hint: "The lowest a ride can ever cost", step: "0.01" },
    { key: "surgeAdjustment", label: "Flat adjustment ($)", hint: "Added to every fare (leave 0 normally)", step: "0.01" },
    { key: "xlMultiplier", label: "XL multiplier (×)", hint: "An XL ride costs this many times the standard fare (1 = same price)", step: "0.1" },
    { key: "suvMultiplier", label: "SUV multiplier (×)", hint: "An SUV ride costs this many times the standard fare; wheelchair-accessible rides always cost the same as Standard", step: "0.1" },
  ];

  // Example fare preview for a typical 5-mile, 15-minute trip.
  const preview = (() => {
    const b = parseFloat(form.baseFare || "0"), pm = parseFloat(form.perMileRate || "0");
    const pmin = parseFloat(form.perMinuteRate || "0"), min = parseFloat(form.minimumFare || "0"), s = parseFloat(form.surgeAdjustment || "0");
    if ([b, pm, pmin, min, s].some((n) => !Number.isFinite(n))) return null;
    const raw = b + pm * 5 + pmin * 15 + s;
    return Math.max(raw, min).toFixed(2);
  })();

  if (isLoading) return <div data-testid="loading-pricing">Loading pricing…</div>;

  return (
    <div data-testid="panel-pricing" className="max-w-lg">
      <div className="flex items-center gap-2 mb-2">
        <DollarSign className="w-6 h-6 text-green-700" />
        <h2 className="text-2xl font-bold">Pricing</h2>
      </div>
      <p className="text-muted-foreground text-sm mb-6">
        One central rate for the whole app — every ride is priced the same, no matter which driver takes it.
        Changes apply to all new fares immediately.
      </p>

      <div className="space-y-4">
        {fields.map((f) => (
          <div key={f.key}>
            <label className="text-sm font-medium">{f.label}</label>
            <Input
              type="number"
              step={f.step}
              min="0"
              value={form[f.key] ?? ""}
              onChange={(e) => setForm((prev) => ({ ...prev, [f.key]: e.target.value }))}
              data-testid={`rate-${f.key}`}
            />
            <p className="text-xs text-muted-foreground mt-1">{f.hint}</p>
          </div>
        ))}

        {preview && (
          <div className="rounded-lg border bg-muted/40 px-4 py-3 text-sm" data-testid="fare-preview">
            Example: a <span className="font-medium">5&nbsp;mi · 15&nbsp;min</span> ride would cost <span className="font-bold">${preview}</span>.
          </div>
        )}

        <Button
          onClick={() => save.mutate(form)}
          disabled={save.isPending}
          data-testid="btn-save-rate"
        >
          {save.isPending ? "Saving…" : "Save fares"}
        </Button>
      </div>
    </div>
  );
}

function ReconciliationPanel() {
  const { toast } = useToast();
  // Track in-flight retries per ride id — a single shared mutation.isPending
  // can't distinguish rows, so concurrent retries would mis-render each other.
  const [retrying, setRetrying] = useState<Set<string>>(new Set());
  const { data, isLoading } = useQuery<{ rides: any[] }>({
    queryKey: [AWAITING_SETTLEMENT_KEY],
    // Poll so newly-stuck settlements surface without a manual refresh.
    refetchInterval: 30000,
  });
  const rides = data?.rides ?? [];

  const retry = useMutation({
    mutationFn: async (rideId: string) => {
      const res = await apiRequest("POST", `/api/admin/rides/${rideId}/retry-settlement`);
      return res.json();
    },
    onMutate: (rideId: string) => setRetrying((prev) => new Set(prev).add(rideId)),
    onSuccess: (result) => {
      // Honor the route's own success flag rather than assuming every 2xx
      // settled — result.success is true only when the ride reached paid_card.
      if (result?.success) {
        toast({ title: "Settlement completed", description: "Driver credited and ride marked paid." });
      } else {
        toast({ title: "Not fully settled", description: "The retry ran but the ride isn't marked paid — check the details.", variant: "destructive" });
      }
    },
    onError: (err: Error & { status?: number }) => {
      // A 422 is a deliberate refusal (overage settlement → manual only), not a
      // failure — show it as info, and the query refresh below will flip the row
      // to its "Manual only" state.
      if (err.status === 422) {
        toast({ title: "Manual reconciliation required", description: err.message });
      } else {
        toast({ title: "Retry failed", description: err.message, variant: "destructive" });
      }
    },
    // Refresh the queue either way — a success drops the ride, a failure keeps it.
    onSettled: (_d, _e, rideId) => {
      setRetrying((prev) => { const next = new Set(prev); next.delete(rideId); return next; });
      queryClient.invalidateQueries({ queryKey: [AWAITING_SETTLEMENT_KEY] });
    },
  });

  const fullName = (f?: string | null, l?: string | null) => [f, l].filter(Boolean).join(" ") || "Unknown";
  const owed = (r: any) => {
    // Match the server's settlement math (actualFare only, no estimatedFare
    // fallback) so the displayed amount can't disagree with what's settled.
    const fare = parseFloat(r.actualFare ?? "0");
    const tip = parseFloat(r.tipAmount ?? "0");
    return (fare + tip).toFixed(2);
  };

  if (isLoading) return <div data-testid="loading-reconciliation">Loading reconciliation queue…</div>;

  return (
    <div data-testid="panel-reconciliation">
      <div className="flex items-center gap-2 mb-2">
        <Banknote className="w-6 h-6 text-red-600" />
        <h2 className="text-2xl font-bold">Payment Reconciliation</h2>
      </div>
      <p className="text-muted-foreground text-sm mb-4">
        {rides.length} ride{rides.length === 1 ? "" : "s"} whose card settlement failed after completion. The trip
        closed but the charge/driver credit did not go through — the driver may be unpaid. Auto-refreshes every 30s.
      </p>

      {rides.length > 0 && (
        <div className="mb-4 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900" data-testid="reconciliation-guidance">
          Use <span className="font-medium">Retry settlement</span> to re-run the charge and driver credit. It's
          idempotent — safe to run more than once; it won't double-pay the driver or double-charge the rider. If a retry
          keeps failing, investigate the Stripe PI directly.
        </div>
      )}

      <div className="space-y-3">
        {rides.map((r) => (
          <Card key={r.id} className="border-red-300 border" data-testid={`settlement-failed-${r.id}`}>
            <CardContent className="pt-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex-1 min-w-[220px]">
                  <div className="flex items-center gap-2 mb-2 flex-wrap">
                    <Badge className="bg-red-600">Settlement failed</Badge>
                    <Badge variant="outline">{r.paymentMethod ?? "card"}</Badge>
                    <span className="font-semibold text-lg">${owed(r)}</span>
                    <span className="text-xs text-muted-foreground">owed to driver</span>
                  </div>
                  <p className="text-sm">
                    <span className="font-medium">Driver:</span> {fullName(r.driverFirstName, r.driverLastName)}
                    {r.driverPhone && <span className="text-muted-foreground"> · {r.driverPhone}</span>}
                  </p>
                  <p className="text-sm">
                    <span className="font-medium">Rider:</span> {fullName(r.riderFirstName, r.riderLastName)}
                    {r.riderPhone && <span className="text-muted-foreground"> · {r.riderPhone}</span>}
                  </p>
                  <p className="text-xs text-muted-foreground mt-1">
                    Completed {r.completedAt ? new Date(r.completedAt).toLocaleString() : "—"} · ride {String(r.id).slice(0, 8)}…
                  </p>
                  {r.stripePaymentIntentId && !String(r.stripePaymentIntentId).startsWith("virtual-") && (
                    <p className="text-xs text-muted-foreground mt-1 break-all">
                      Stripe PI: <span className="font-mono">{r.stripePaymentIntentId}</span>
                    </p>
                  )}
                </div>
                <div className="flex flex-col gap-2 items-stretch min-w-[150px]">
                  {r.requiresManualReconciliation ? (
                    <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-3 py-2" data-testid={`manual-only-${r.id}`}>
                      <span className="font-medium">Manual only.</span> This charge exceeds what was authorized, so it
                      can't be safely auto-retried — reconcile in Stripe.
                    </div>
                  ) : (
                    <Button
                      size="sm"
                      onClick={() => retry.mutate(r.id)}
                      disabled={retrying.has(r.id)}
                      data-testid={`retry-settlement-${r.id}`}
                    >
                      {retrying.has(r.id) ? "Retrying…" : "Retry settlement"}
                    </Button>
                  )}
                </div>
              </div>
            </CardContent>
          </Card>
        ))}
        {rides.length === 0 && (
          <p className="text-muted-foreground text-center py-8" data-testid="reconciliation-empty">
            No failed settlements. All completed rides are settled.
          </p>
        )}
      </div>
    </div>
  );
}


// Outbound email either works or it does not, and when it does not the cause
// is almost always configuration the provider rejects — invisible unless you
// read deploy logs. One button, real answer.
function EmailHealthCard() {
  const { toast } = useToast();
  const [result, setResult] = useState<{ ok: boolean; error?: string; to?: string } | null>(null);
  const { data: status } = useQuery<{
    host: string; port: number; user: string; passwordPresent: boolean; from: string; fromDomain: string; fromMismatch: boolean;
  }>({ queryKey: ["/api/admin/email-status"] });

  const testMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/admin/test-email", {});
      return res.json();
    },
    onSuccess: (data: any) => {
      setResult(data);
      if (data.ok) {
        toast({ title: "Test email sent", description: `Check the inbox for ${data.to}.` });
      }
    },
    onError: (err: Error) => {
      setResult({ ok: false, error: err.message });
    },
  });

  const broken = status && (!status.passwordPresent || status.fromMismatch);

  return (
    <Card data-testid="email-health-card">
      <CardContent className="pt-6 space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="font-semibold text-sm">Email delivery</h3>
            {status ? (
              <p className="text-xs text-muted-foreground mt-1" data-testid="text-email-status">
                {status.passwordPresent ? "Gmail app password set" : "No Gmail app password"} · {status.host}:{status.port} · sending as{" "}
                <span className="font-mono">{status.from}</span>
              </p>
            ) : (
              <p className="text-xs text-muted-foreground mt-1">Checking…</p>
            )}
            {broken && (
              <p className="text-xs text-red-600 mt-1" data-testid="text-email-warning">
                {!status?.passwordPresent
                  ? "SMTP_PASS (the Gmail app password) is missing — no email can be sent."
                  : `EMAIL_FROM (${status.from}) is not the Gmail account (${status.user}): Gmail rewrites the sender unless that address is verified as a send-as in Gmail.`}
              </p>
            )}
          </div>
          <Button
            size="sm"
            variant="outline"
            onClick={() => testMutation.mutate()}
            disabled={testMutation.isPending}
            data-testid="btn-test-email"
          >
            {testMutation.isPending ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : null}
            Send test email
          </Button>
        </div>
        {result && (
          <div
            className={`text-xs rounded-md p-2 ${result.ok ? "bg-green-50 text-green-800" : "bg-red-50 text-red-800"}`}
            data-testid="text-email-test-result"
          >
            {result.ok
              ? `Sent to ${result.to} — check that inbox.`
              : `Failed: ${result.error}`}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

// ── Announcements ───────────────────────────────────────────────────────────
// The only admin-to-rider channel. Everything else the app sends is triggered
// by a ride event; this is where a human tells people something.
function AnnouncementsPanel() {
  const { toast } = useToast();
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [audience, setAudience] = useState<AnnouncementAudience>("riders");
  const [urgent, setUrgent] = useState(false);
  const [emailAlso, setEmailAlso] = useState(false);
  const [personQuery, setPersonQuery] = useState("");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const { data: counts } = useQuery<{ all: number; riders: number; drivers: number }>({
    queryKey: ["/api/admin/announcements/audience-counts"],
  });
  const { data: history = [] } = useQuery<any[]>({ queryKey: ["/api/admin/announcements"] });
  const { data: allUsers = [] } = useQuery<any[]>({
    queryKey: ["/api/admin/users"],
    enabled: audience === "specific",
  });

  const matches = personQuery.trim().length === 0
    ? []
    : allUsers
        .filter((u: any) => {
          const hay = `${u.firstName ?? ""} ${u.lastName ?? ""} ${u.email ?? ""} ${u.phone ?? ""}`.toLowerCase();
          return hay.includes(personQuery.trim().toLowerCase());
        })
        .slice(0, 8);

  const sendMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/admin/announcements", {
        title, body, audience, urgent, emailAlso,
        targetUserIds: audience === "specific" ? selectedIds : undefined,
      });
      return res.json();
    },
    onSuccess: (data: any) => {
      toast({
        title: "Announcement sent",
        description: `Delivered to ${data.delivered} of ${data.recipientCount} ${data.recipientCount === 1 ? "person" : "people"}.`,
      });
      setTitle(""); setBody(""); setSelectedIds([]); setPersonQuery(""); setUrgent(false); setEmailAlso(false);
      queryClient.invalidateQueries({ queryKey: ["/api/admin/announcements"] });
    },
    onError: (err: Error) => {
      toast({ title: "Couldn't send", description: err.message, variant: "destructive" });
    },
  });

  const reach = audience === "specific"
    ? selectedIds.length
    : audience === "all" ? counts?.all ?? 0 : audience === "riders" ? counts?.riders ?? 0 : counts?.drivers ?? 0;
  const canSend = title.trim().length > 0 && body.trim().length > 0 && reach > 0 && !sendMutation.isPending;

  const audienceOptions: { id: AnnouncementAudience; label: string; hint: string }[] = [
    { id: "riders", label: "Riders", hint: `${counts?.riders ?? "—"} people` },
    { id: "drivers", label: "Drivers", hint: `${counts?.drivers ?? "—"} people` },
    { id: "all", label: "Everyone", hint: `${counts?.all ?? "—"} people` },
    { id: "specific", label: "Specific people", hint: `${selectedIds.length} selected` },
  ];

  return (
    <div className="space-y-6" data-testid="announcements-panel">
      <div>
        <h2 className="text-2xl font-bold">Announcements</h2>
        <p className="text-sm text-muted-foreground">
          Send a message to riders or drivers. It appears in their app and as a notification.
        </p>
      </div>

      <EmailHealthCard />

      <Card>
        <CardContent className="pt-6 space-y-4">
          <div>
            <label className="text-sm font-medium">Who should receive this?</label>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2 mt-2">
              {audienceOptions.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setAudience(opt.id)}
                  className={`rounded-md border p-3 text-left transition ${
                    audience === opt.id ? "border-primary bg-primary/5 ring-1 ring-primary" : "hover:bg-gray-50"
                  }`}
                  data-testid={`audience-${opt.id}`}
                >
                  <div className="text-sm font-medium">{opt.label}</div>
                  <div className="text-xs text-muted-foreground">{opt.hint}</div>
                </button>
              ))}
            </div>
          </div>

          {audience === "specific" && (
            <div className="space-y-2">
              <label className="text-sm font-medium">Find people</label>
              <Input
                value={personQuery}
                onChange={(e) => setPersonQuery(e.target.value)}
                placeholder="Search by name, email, or phone"
                data-testid="input-person-search"
              />
              {matches.length > 0 && (
                <div className="border rounded-md divide-y">
                  {matches.map((u: any) => {
                    const chosen = selectedIds.includes(u.id);
                    return (
                      <button
                        key={u.id}
                        type="button"
                        onClick={() =>
                          setSelectedIds((prev) => (chosen ? prev.filter((id) => id !== u.id) : [...prev, u.id]))
                        }
                        className={`w-full text-left p-2 text-sm flex items-center justify-between ${chosen ? "bg-primary/5" : "hover:bg-gray-50"}`}
                        data-testid={`person-option-${u.id}`}
                      >
                        <span>
                          {u.firstName} {u.lastName} <span className="text-muted-foreground">· {u.email}</span>
                        </span>
                        {chosen && <CheckCircle className="w-4 h-4 text-primary" />}
                      </button>
                    );
                  })}
                </div>
              )}
              {selectedIds.length > 0 && (
                <p className="text-xs text-muted-foreground" data-testid="text-selected-count">
                  {selectedIds.length} selected.{" "}
                  <button type="button" className="underline" onClick={() => setSelectedIds([])}>Clear</button>
                </p>
              )}
            </div>
          )}

          <div>
            <label className="text-sm font-medium">Title</label>
            <Input
              value={title}
              onChange={(e) => setTitle(e.target.value.slice(0, ANNOUNCEMENT_TITLE_MAX))}
              placeholder="Service paused tonight"
              className="mt-1"
              data-testid="input-announcement-title"
            />
          </div>

          <div>
            <label className="text-sm font-medium">Message</label>
            <Textarea
              value={body}
              onChange={(e) => setBody(e.target.value.slice(0, ANNOUNCEMENT_BODY_MAX))}
              placeholder="Because of the snow, we are pausing rides until 6am tomorrow. Scheduled rides will be rebooked."
              rows={4}
              className="mt-1"
              data-testid="input-announcement-body"
            />
            <p className="text-xs text-muted-foreground mt-1">{body.length}/{ANNOUNCEMENT_BODY_MAX}</p>
          </div>

          <div className="space-y-2">
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                checked={urgent}
                onChange={(e) => setUrgent(e.target.checked)}
                className="mt-1"
                data-testid="checkbox-urgent"
              />
              <span>
                <span className="font-medium">Urgent</span>
                <span className="block text-xs text-muted-foreground">
                  Reaches people who muted routine notifications, and stays on screen until tapped. Use for safety and
                  compliance only.
                </span>
              </span>
            </label>
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                checked={emailAlso}
                onChange={(e) => setEmailAlso(e.target.checked)}
                className="mt-1"
                data-testid="checkbox-email-also"
              />
              <span>
                <span className="font-medium">Also send as email</span>
                <span className="block text-xs text-muted-foreground">
                  For anything people may need to read later or act on.
                </span>
              </span>
            </label>
          </div>

          <div className="flex items-center justify-between border-t pt-4">
            <p className="text-sm text-muted-foreground" data-testid="text-reach">
              Will reach <span className="font-medium text-foreground">{reach}</span>{" "}
              {reach === 1 ? "person" : "people"}
            </p>
            <Button onClick={() => sendMutation.mutate()} disabled={!canSend} data-testid="btn-send-announcement">
              {sendMutation.isPending ? (
                <><Loader2 className="w-4 h-4 mr-2 animate-spin" /> Sending…</>
              ) : (
                <><Send className="w-4 h-4 mr-2" /> Send announcement</>
              )}
            </Button>
          </div>
        </CardContent>
      </Card>

      <div>
        <h3 className="text-lg font-semibold mb-2">Sent</h3>
        {history.length === 0 ? (
          <p className="text-sm text-muted-foreground" data-testid="text-no-announcements">
            Nothing sent yet.
          </p>
        ) : (
          <div className="space-y-2">
            {history.map((a: any) => (
              <Card key={a.id} data-testid={`announcement-${a.id}`}>
                <CardContent className="py-3">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="font-medium text-sm">
                        {a.urgent && <span className="text-red-600 mr-1">URGENT</span>}
                        {a.title}
                      </p>
                      <p className="text-sm text-muted-foreground whitespace-pre-wrap">{a.body}</p>
                    </div>
                    <div className="text-right text-xs text-muted-foreground shrink-0">
                      <div>{a.audience}</div>
                      <div>{a.recipientCount} sent</div>
                      <div>{a.createdAt ? new Date(a.createdAt).toLocaleString() : ""}</div>
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function SosPanel() {
  const { toast } = useToast();
  const { data, isLoading } = useQuery<{ incidents: any[] }>({
    queryKey: [SOS_INCIDENTS_KEY],
    // Live queue: pull every 15s so incidents that arrive while this tab is
    // open surface without a manual refresh, complementing the WebSocket push.
    refetchInterval: 15000,
  });
  const incidents = data?.incidents ?? [];

  const acknowledge = useMutation({
    mutationFn: async (id: string) => {
      const res = await apiRequest("POST", `/api/admin/emergency-incidents/${id}/acknowledge`);
      return res.json();
    },
    onSuccess: () => toast({ title: "Incident acknowledged" }),
    onError: (err: Error) => toast({ title: "Acknowledge failed", description: err.message, variant: "destructive" }),
    // Always re-sync — a 409 (another admin already acted) means our view is
    // stale and must refresh too, not just on success.
    onSettled: () => queryClient.invalidateQueries({ queryKey: [SOS_INCIDENTS_KEY] }),
  });

  const resolve = useMutation({
    mutationFn: async (id: string) => {
      const res = await apiRequest("POST", `/api/admin/emergency-incidents/${id}/resolve`);
      return res.json();
    },
    onSuccess: () => toast({ title: "Incident resolved" }),
    onError: (err: Error) => toast({ title: "Resolve failed", description: err.message, variant: "destructive" }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: [SOS_INCIDENTS_KEY] }),
  });

  if (isLoading) return <div data-testid="loading-sos">Loading emergency incidents…</div>;

  const openCount = incidents.filter((i) => i.status !== "resolved").length;
  const unackCount = incidents.filter((i) => i.status !== "resolved" && !i.acknowledgedAt).length;

  return (
    <div data-testid="panel-sos">
      <div className="flex items-center gap-2 mb-2">
        <Siren className="w-6 h-6 text-red-600" />
        <h2 className="text-2xl font-bold">SOS / Emergency</h2>
      </div>
      <p className="text-muted-foreground text-sm mb-6">
        {openCount} open · {unackCount} unacknowledged · {incidents.length} total. Auto-refreshes every 15s.
      </p>

      {unackCount > 0 && (
        <div className="mb-4 rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800 flex items-center gap-2" data-testid="sos-unack-banner">
          <AlertTriangle className="w-4 h-4" />
          {unackCount} unacknowledged emergency {unackCount === 1 ? "incident needs" : "incidents need"} attention. If you can't reach the rider, escalate to 911.
        </div>
      )}

      <div className="space-y-3">
        {incidents.map((inc) => {
          const resolved = inc.status === "resolved";
          const acknowledged = !!inc.acknowledgedAt;
          const urgent = !resolved && !acknowledged;
          const loc = inc.location as { lat: number; lng: number } | null;
          return (
            <Card
              key={inc.id}
              className={urgent ? "border-red-500 border-2 bg-red-50" : resolved ? "opacity-70" : "border-orange-300"}
              data-testid={`sos-incident-${inc.id}`}
            >
              <CardContent className="pt-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex-1 min-w-[220px]">
                    <div className="flex items-center gap-2 mb-2 flex-wrap">
                      <Badge className={resolved ? "bg-gray-500" : "bg-red-600"}>{resolved ? "Resolved" : "ACTIVE"}</Badge>
                      <Badge variant="outline">{inc.incidentType}</Badge>
                      {!resolved && (acknowledged
                        ? <Badge variant="outline" className="text-green-700 border-green-400">Acknowledged</Badge>
                        : <Badge className="bg-orange-500">Needs acknowledgement</Badge>)}
                    </div>
                    <p className="font-medium">
                      {inc.riderName || "Unknown rider"}
                      {inc.riderPhone && <span className="text-muted-foreground font-normal"> · {inc.riderPhone}</span>}
                    </p>
                    {inc.description && <p className="text-sm mt-1">{inc.description}</p>}
                    <p className="text-xs text-muted-foreground mt-1">
                      {inc.createdAt ? new Date(inc.createdAt).toLocaleString() : "—"}
                      {inc.emergencyContactAlerted && " · emergency contact alerted"}
                    </p>
                    {acknowledged && (
                      <p className="text-xs text-green-700 mt-1">
                        Acknowledged{inc.acknowledgedByName ? ` by ${inc.acknowledgedByName}` : ""}
                        {inc.acknowledgedAt ? ` at ${new Date(inc.acknowledgedAt).toLocaleString()}` : ""}
                      </p>
                    )}
                  </div>
                  <div className="flex flex-col gap-2 items-stretch min-w-[160px]">
                    {inc.riderPhone && (
                      <a href={`tel:${inc.riderPhone}`} data-testid={`sos-call-${inc.id}`}>
                        <Button size="sm" variant="outline" className="w-full">
                          <Phone className="w-4 h-4 mr-1" /> Call rider
                        </Button>
                      </a>
                    )}
                    {loc && (
                      <a href={`https://maps.google.com/?q=${loc.lat},${loc.lng}`} target="_blank" rel="noreferrer" data-testid={`sos-map-${inc.id}`}>
                        <Button size="sm" variant="outline" className="w-full">
                          <MapPinned className="w-4 h-4 mr-1" /> Location
                        </Button>
                      </a>
                    )}
                    {inc.shareToken && (
                      <a href={`/emergency/${inc.shareToken}`} target="_blank" rel="noreferrer" data-testid={`sos-live-${inc.id}`}>
                        <Button size="sm" variant="outline" className="w-full">
                          <MapPin className="w-4 h-4 mr-1" /> Live track
                        </Button>
                      </a>
                    )}
                    {!resolved && !acknowledged && (
                      <Button
                        size="sm"
                        onClick={() => acknowledge.mutate(inc.id)}
                        disabled={acknowledge.isPending && acknowledge.variables === inc.id}
                        data-testid={`sos-ack-${inc.id}`}
                      >
                        Acknowledge
                      </Button>
                    )}
                    {!resolved && (
                      <Button
                        size="sm"
                        variant="destructive"
                        onClick={() => resolve.mutate(inc.id)}
                        disabled={resolve.isPending && resolve.variables === inc.id}
                        data-testid={`sos-resolve-${inc.id}`}
                      >
                        Resolve
                      </Button>
                    )}
                  </div>
                </div>
              </CardContent>
            </Card>
          );
        })}
        {incidents.length === 0 && (
          <p className="text-muted-foreground text-center py-8" data-testid="sos-empty">No emergency incidents. All clear.</p>
        )}
      </div>
    </div>
  );
}

function LostFoundPanel() {
  const { toast } = useToast();
  const { data: reports = [], isLoading } = useQuery<any[]>({
    queryKey: ["/api/admin/lost-found"],
  });

  const updateReport = useMutation({
    mutationFn: async ({ id, status }: { id: string; status: string }) => {
      const res = await apiRequest("PATCH", `/api/admin/lost-found/${id}`, { status });
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/lost-found"] });
      toast({ title: "Report updated" });
    },
    onError: (err: Error) => toast({ title: "Update failed", description: err.message, variant: "destructive" }),
  });

  if (isLoading) return <div data-testid="loading-lost-found">Loading…</div>;

  const open = reports.filter((r) => !["returned", "closed_not_found", "closed_no_response"].includes(r.status));

  return (
    <div data-testid="panel-lost-found">
      <h2 className="text-2xl font-bold mb-2">Lost & Found</h2>
      <p className="text-muted-foreground text-sm mb-6">{open.length} open · {reports.length} total</p>
      <div className="space-y-3">
        {reports.map((report) => (
          <Card key={report.id} data-testid={`lost-found-admin-${report.id}`}>
            <CardContent className="pt-4">
              <div className="flex flex-wrap items-start justify-between gap-2 mb-2">
                <div>
                  <Badge variant="outline" className="mr-2">{report.itemCategory}</Badge>
                  <Badge variant={open.some((o) => o.id === report.id) ? "destructive" : "default"}>{report.status}</Badge>
                  <p className="font-medium mt-2">{report.itemDescription}</p>
                  <p className="text-xs text-muted-foreground mt-1">
                    Ride {report.rideId?.slice(0, 8)}… · {new Date(report.createdAt).toLocaleString()}
                  </p>
                </div>
                {open.some((o) => o.id === report.id) && (
                  <div className="flex gap-2">
                    <Button size="sm" variant="outline" onClick={() => updateReport.mutate({ id: report.id, status: "closed_no_response" })}>
                      Close
                    </Button>
                    <Button size="sm" onClick={() => updateReport.mutate({ id: report.id, status: "returned" })}>
                      Mark returned
                    </Button>
                  </div>
                )}
              </div>
              {report.driverNote && <p className="text-sm text-muted-foreground">Driver: {report.driverNote}</p>}
              {report.riderNote && <p className="text-sm text-muted-foreground">Rider: {report.riderNote}</p>}
            </CardContent>
          </Card>
        ))}
        {reports.length === 0 && (
          <p className="text-muted-foreground text-center py-8">No lost & found reports yet.</p>
        )}
      </div>
    </div>
  );
}

function DisputesPanel() {
  const { data: allDisputes = [], isLoading } = useQuery<any[]>({ queryKey: ["/api/admin/disputes"] });
  const { toast } = useToast();
  const [resolution, setResolution] = useState("");
  const [selectedDispute, setSelectedDispute] = useState<string | null>(null);

  const resolveDispute = useMutation({
    mutationFn: async ({ disputeId, resolution }: { disputeId: string; resolution: string }) => {
      await apiRequest("PATCH", `/api/admin/disputes/${disputeId}`, { resolution });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/disputes"] });
      queryClient.invalidateQueries({ queryKey: ["/api/admin/dashboard"] });
      setSelectedDispute(null);
      setResolution("");
      toast({ title: "Dispute resolved" });
    },
    onError: (err: any) => toast({ title: "Resolve failed", description: err.message, variant: "destructive" }),
  });

  if (isLoading) return <div data-testid="loading-disputes">Loading disputes...</div>;

  return (
    <div data-testid="panel-disputes">
      <h2 className="text-2xl font-bold mb-6">Dispute Management</h2>
      <div className="space-y-3">
        {allDisputes.map((dispute: any) => (
          <Card key={dispute.id} data-testid={`dispute-card-${dispute.id}`}>
            <CardContent className="pt-4">
              <div className="flex items-start justify-between flex-wrap gap-2">
                <div className="flex-1 min-w-[200px]">
                  <div className="flex items-center gap-2 mb-2">
                    <Badge variant={dispute.status === "resolved" ? "default" : "destructive"}>{dispute.status}</Badge>
                    <Badge variant="outline">{dispute.type}</Badge>
                  </div>
                  <p className="text-sm">{dispute.description}</p>
                  {dispute.resolution && (
                    <p className="text-sm text-green-700 mt-1"><span className="font-medium">Resolution:</span> {dispute.resolution}</p>
                  )}
                  <p className="text-xs text-muted-foreground mt-1">
                    Ride: {dispute.rideId} | Filed: {new Date(dispute.createdAt).toLocaleString()}
                  </p>
                </div>
                {dispute.status === "pending" && (
                  <div>
                    {selectedDispute === dispute.id ? (
                      <div className="flex flex-col gap-2 w-64">
                        <Textarea
                          placeholder="Enter resolution..."
                          value={resolution}
                          onChange={(e) => setResolution(e.target.value)}
                          data-testid={`input-resolution-${dispute.id}`}
                        />
                        <div className="flex gap-2">
                          <Button size="sm" onClick={() => resolveDispute.mutate({ disputeId: dispute.id, resolution })}
                            disabled={!resolution.trim()} data-testid={`btn-submit-resolution-${dispute.id}`}>
                            Submit
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => { setSelectedDispute(null); setResolution(""); }}>Cancel</Button>
                        </div>
                      </div>
                    ) : (
                      <Button size="sm" onClick={() => setSelectedDispute(dispute.id)} data-testid={`btn-resolve-dispute-${dispute.id}`}>
                        Resolve
                      </Button>
                    )}
                  </div>
                )}
              </div>
            </CardContent>
          </Card>
        ))}
        {allDisputes.length === 0 && <p className="text-muted-foreground text-center py-8">No disputes found.</p>}
      </div>
    </div>
  );
}

function FinancesPanel() {
  const currentYear = new Date().getFullYear();
  const [year, setYear] = useState(currentYear);

  const { data: summary, isLoading } = useQuery<{
    totalRevenue: number; totalFares: number; totalTips: number;
    totalCancellationFees: number; rideCount: number;
    platformShare?: number; platformShareCollected?: number; platformShareUncollected?: number;
    driverShare?: number; fleetShare?: number; cashRides?: number; cashRidesUnsettled?: number;
  }>({ queryKey: [`/api/admin/finances?year=${year}`] });

  if (isLoading) return <div data-testid="loading-finances">Loading finances...</div>;

  return (
    <div data-testid="panel-finances">
      <div className="flex items-center justify-between mb-6">
        <h2 className="text-2xl font-bold">Financial Summary</h2>
        <Select value={String(year)} onValueChange={(v) => setYear(parseInt(v))}>
          <SelectTrigger className="w-32" data-testid="select-year">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {[currentYear, currentYear - 1, currentYear - 2].map(y => (
              <SelectItem key={y} value={String(y)}>{y}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        <Card data-testid="stat-total-revenue">
          <CardContent className="pt-6">
            <p className="text-sm text-muted-foreground">Total Revenue</p>
            <p className="text-3xl font-bold text-green-700">${(summary?.totalRevenue || 0).toFixed(2)}</p>
            <p className="text-xs text-muted-foreground mt-1">Gross: every fare, tip and fee that passed through. Drivers' share included.</p>
          </CardContent>
        </Card>
        <Card data-testid="stat-platform-share">
          <CardContent className="pt-6">
            <p className="text-sm text-muted-foreground">PG Ride's Share</p>
            <p className="text-3xl font-bold text-green-700">${(summary?.platformShare || 0).toFixed(2)}</p>
            <p className="text-xs text-muted-foreground mt-1">15% of fares, before card fees. What the company actually keeps.</p>
          </CardContent>
        </Card>
        <Card data-testid="stat-platform-share-collected">
          <CardContent className="pt-6">
            <p className="text-sm text-muted-foreground">Collected So Far</p>
            <p className="text-2xl font-bold">${(summary?.platformShareCollected || 0).toFixed(2)}</p>
            <p className="text-xs text-muted-foreground mt-1">
              Of PG Ride's share: cards that settled and statements that were paid.
              {(summary?.platformShareUncollected || 0) > 0 ? ` $${(summary?.platformShareUncollected || 0).toFixed(2)} not collected (cash fares, statements still owed).` : ""}
            </p>
          </CardContent>
        </Card>
        <Card data-testid="stat-cash-tail">
          <CardContent className="pt-6">
            <p className="text-sm text-muted-foreground">Cash Rides (discontinued)</p>
            <p className="text-2xl font-bold">{summary?.cashRides ?? 0}</p>
            <p className="text-xs text-muted-foreground mt-1">
              PG Ride no longer takes cash.
              {(summary?.cashRidesUnsettled || 0) > 0
                ? ` ${summary?.cashRidesUnsettled} still waiting for a driver to confirm the money.`
                : " Every one of them is settled."}
            </p>
          </CardContent>
        </Card>
        <Card data-testid="stat-driver-share">
          <CardContent className="pt-6">
            <p className="text-sm text-muted-foreground">Drivers' Share</p>
            <p className="text-2xl font-bold">${(summary?.driverShare || 0).toFixed(2)}</p>
            <p className="text-xs text-muted-foreground mt-1">85% of fares, paid to drivers. Tips are on top.</p>
            {(summary?.fleetShare ?? 0) > 0 && <p className="text-xs text-muted-foreground" data-testid="text-fleet-share">Of drivers' 85% on fleet cars, ${(summary?.fleetShare || 0).toFixed(2)} went to fleet owners (25%) and is not in the figure above.</p>}
          </CardContent>
        </Card>
        <Card data-testid="stat-total-fares">
          <CardContent className="pt-6">
            <p className="text-sm text-muted-foreground">Total Fares</p>
            <p className="text-2xl font-bold">${(summary?.totalFares || 0).toFixed(2)}</p>
          </CardContent>
        </Card>
        <Card data-testid="stat-total-tips">
          <CardContent className="pt-6">
            <p className="text-sm text-muted-foreground">Total Tips</p>
            <p className="text-2xl font-bold">${(summary?.totalTips || 0).toFixed(2)}</p>
          </CardContent>
        </Card>
        <Card data-testid="stat-cancellation-fees">
          <CardContent className="pt-6">
            <p className="text-sm text-muted-foreground">Cancellation Fees</p>
            <p className="text-2xl font-bold">${(summary?.totalCancellationFees || 0).toFixed(2)}</p>
            <p className="text-xs text-muted-foreground mt-1">80% to the driver, 20% to the community pool. None of it is PG Ride's.</p>
          </CardContent>
        </Card>
        <Card data-testid="stat-ride-count">
          <CardContent className="pt-6">
            <p className="text-sm text-muted-foreground">Completed Rides</p>
            <p className="text-2xl font-bold">{summary?.rideCount || 0}</p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function OwnershipPanel() {
  const { data, isLoading } = useQuery<{
    owners: any[]; allRecords: any[]; certificates: any[]; rebalanceLog: any[];
  }>({ queryKey: ["/api/admin/ownership"] });
  const { toast } = useToast();

  const recalculate = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/admin/ownership/recalculate");
      return res.json();
    },
    onSuccess: (result: any) => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/ownership"] });
      queryClient.invalidateQueries({ queryKey: ["/api/admin/dashboard"] });
      toast({
        title: "Ownership recalculated",
        description: `Qualified: ${result.qualified?.length || 0}, Disqualified: ${result.disqualified?.length || 0}`,
      });
    },
  });

  if (isLoading) return <div data-testid="loading-ownership">Loading ownership data...</div>;

  const owners = data?.owners || [];
  const allRecords = data?.allRecords || [];
  const certificates = data?.certificates || [];

  return (
    <div data-testid="panel-ownership">
      <div className="flex items-center justify-between mb-6">
        <h2 className="text-2xl font-bold">Driver Ownership</h2>
        <Button onClick={() => recalculate.mutate()} disabled={recalculate.isPending} data-testid="btn-recalculate-ownership">
          {recalculate.isPending ? "Recalculating..." : "Recalculate Ownership"}
        </Button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-6">
        <Card>
          <CardContent className="pt-6 text-center">
            <p className="text-sm text-muted-foreground">Active Owners</p>
            <p className="text-3xl font-bold text-yellow-600">{owners.length}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-6 text-center">
            <p className="text-sm text-muted-foreground">Active Certificates</p>
            <p className="text-3xl font-bold text-blue-600">{certificates.length}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-6 text-center">
            <p className="text-sm text-muted-foreground">Driver Pool</p>
            <p className="text-3xl font-bold text-green-600">49%</p>
          </CardContent>
        </Card>
      </div>

      <h3 className="text-lg font-semibold mb-3">All Driver Ownership Records</h3>
      <div className="space-y-3">
        {allRecords.map((record: any) => (
          <Card key={record.id} data-testid={`ownership-record-${record.id}`}>
            <CardContent className="pt-4">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div>
                  <p className="font-semibold">{record.driver?.firstName} {record.driver?.lastName}</p>
                  <p className="text-sm text-muted-foreground">{record.driver?.email}</p>
                  <div className="flex gap-2 mt-1">
                    <Badge variant={record.status === "lifetime" ? "default" : record.status === "ad_hoc" ? "secondary" : "outline"}>
                      {record.status}
                    </Badge>
                    {record.hasAdverseRecord && <Badge variant="destructive">Adverse Record</Badge>}
                  </div>
                </div>
                <div className="text-right text-sm">
                  <p>Qualifying Weeks: <span className="font-bold">{record.totalQualifyingWeeks || 0}</span>/12</p>
                  <p>Total Hours: <span className="font-bold">{((record.totalLifetimeMinutes || 0) / 60).toFixed(1)}</span></p>
                  {record.ratingAtQualification && <p>Rating: {record.ratingAtQualification}</p>}
                </div>
              </div>
            </CardContent>
          </Card>
        ))}
        {allRecords.length === 0 && <p className="text-muted-foreground text-center py-8">No ownership records yet.</p>}
      </div>

      {certificates.length > 0 && (
        <>
          <h3 className="text-lg font-semibold mb-3 mt-6">Active Share Certificates</h3>
          <div className="space-y-2">
            {certificates.map((cert: any) => (
              <Card key={cert.id} data-testid={`certificate-${cert.id}`}>
                <CardContent className="pt-4 flex items-center justify-between">
                  <div>
                    <p className="font-mono text-sm">{cert.certificateNumber}</p>
                    <p className="text-xs text-muted-foreground">Owner: {cert.ownerId}</p>
                  </div>
                  <Badge className="text-lg">{parseFloat(cert.sharePercentage || "0").toFixed(2)}%</Badge>
                </CardContent>
              </Card>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function ProfitsPanel() {
  const { data: declarations = [], isLoading } = useQuery<any[]>({ queryKey: ["/api/admin/profits"] });
  const { toast } = useToast();
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [formData, setFormData] = useState({
    fiscalYear: new Date().getFullYear(),
    totalRevenue: "",
    totalExpenses: "",
    netProfit: "",
    distributableProfit: "",
    boardNotes: "",
  });

  const createDeclaration = useMutation({
    mutationFn: async (data: any) => {
      await apiRequest("POST", "/api/admin/profits", data);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/profits"] });
      setShowCreateForm(false);
      toast({ title: "Profit declaration created" });
    },
    onError: (err: any) => toast({ title: "Create failed", description: err.message, variant: "destructive" }),
  });

  const declareProfit = useMutation({
    mutationFn: async (id: string) => {
      await apiRequest("POST", `/api/admin/profits/${id}/declare`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/profits"] });
      toast({ title: "Profit declared for board approval" });
    },
    onError: (err: any) => toast({ title: "Declare failed", description: err.message, variant: "destructive" }),
  });

  const distributeProfit = useMutation({
    mutationFn: async (id: string) => {
      await apiRequest("POST", `/api/admin/profits/${id}/distribute`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/profits"] });
      toast({ title: "Profits distributed to owners" });
    },
    onError: (err: any) => toast({ title: "Distribute failed", description: err.message, variant: "destructive" }),
  });

  if (isLoading) return <div data-testid="loading-profits">Loading profits...</div>;

  return (
    <div data-testid="panel-profits">
      <div className="flex items-center justify-between mb-6">
        <h2 className="text-2xl font-bold">Profit Declarations</h2>
        <Button onClick={() => setShowCreateForm(!showCreateForm)} data-testid="btn-create-declaration">
          {showCreateForm ? "Cancel" : "New Declaration"}
        </Button>
      </div>

      {showCreateForm && (
        <Card className="mb-6">
          <CardContent className="pt-6">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="text-sm font-medium">Fiscal Year</label>
                <Input type="number" value={formData.fiscalYear}
                  onChange={(e) => setFormData({ ...formData, fiscalYear: parseInt(e.target.value) })}
                  data-testid="input-fiscal-year" />
              </div>
              <div>
                <label className="text-sm font-medium">Total Revenue</label>
                <Input type="number" step="0.01" placeholder="0.00" value={formData.totalRevenue}
                  onChange={(e) => setFormData({ ...formData, totalRevenue: e.target.value })}
                  data-testid="input-total-revenue" />
              </div>
              <div>
                <label className="text-sm font-medium">Total Expenses</label>
                <Input type="number" step="0.01" placeholder="0.00" value={formData.totalExpenses}
                  onChange={(e) => setFormData({ ...formData, totalExpenses: e.target.value })}
                  data-testid="input-total-expenses" />
              </div>
              <div>
                <label className="text-sm font-medium">Net Profit</label>
                <Input type="number" step="0.01" placeholder="0.00" value={formData.netProfit}
                  onChange={(e) => setFormData({ ...formData, netProfit: e.target.value })}
                  data-testid="input-net-profit" />
              </div>
              <div>
                <label className="text-sm font-medium">Distributable Profit</label>
                <Input type="number" step="0.01" placeholder="0.00" value={formData.distributableProfit}
                  onChange={(e) => setFormData({ ...formData, distributableProfit: e.target.value })}
                  data-testid="input-distributable-profit" />
              </div>
              <div>
                <label className="text-sm font-medium">Board Notes</label>
                <Textarea value={formData.boardNotes}
                  onChange={(e) => setFormData({ ...formData, boardNotes: e.target.value })}
                  data-testid="input-board-notes" />
              </div>
            </div>
            <Button className="mt-4" onClick={() => createDeclaration.mutate(formData)}
              disabled={createDeclaration.isPending || !formData.totalRevenue}
              data-testid="btn-submit-declaration">
              Create Declaration
            </Button>
          </CardContent>
        </Card>
      )}

      <div className="space-y-3">
        {declarations.map((decl: any) => (
          <Card key={decl.id} data-testid={`declaration-${decl.id}`}>
            <CardContent className="pt-4">
              <div className="flex items-start justify-between flex-wrap gap-2">
                <div>
                  <div className="flex items-center gap-2 mb-1">
                    <h3 className="font-semibold">FY {decl.fiscalYear}</h3>
                    <Badge variant={decl.status === "distributed" ? "default" : decl.status === "declared" ? "secondary" : "outline"}>
                      {decl.status}
                    </Badge>
                  </div>
                  <div className="grid grid-cols-2 gap-x-6 text-sm">
                    <p>Revenue: <span className="font-medium">${parseFloat(decl.totalRevenue || "0").toFixed(2)}</span></p>
                    <p>Expenses: <span className="font-medium">${parseFloat(decl.totalExpenses || "0").toFixed(2)}</span></p>
                    <p>Net Profit: <span className="font-medium">${parseFloat(decl.netProfit || "0").toFixed(2)}</span></p>
                    <p>Distributable: <span className="font-medium">${parseFloat(decl.distributableProfit || "0").toFixed(2)}</span></p>
                  </div>
                  {decl.boardNotes && <p className="text-xs text-muted-foreground mt-1">{decl.boardNotes}</p>}
                </div>
                <div className="flex gap-2">
                  {decl.status === "draft" && (
                    <Button size="sm" onClick={() => declareProfit.mutate(decl.id)}
                      disabled={declareProfit.isPending} data-testid={`btn-declare-${decl.id}`}>
                      Declare
                    </Button>
                  )}
                  {decl.status === "declared" && (
                    <Button size="sm" onClick={() => distributeProfit.mutate(decl.id)}
                      disabled={distributeProfit.isPending} data-testid={`btn-distribute-${decl.id}`}>
                      Distribute
                    </Button>
                  )}
                </div>
              </div>
            </CardContent>
          </Card>
        ))}
        {declarations.length === 0 && <p className="text-muted-foreground text-center py-8">No profit declarations yet.</p>}
      </div>
    </div>
  );
}

function ActivityPanel() {
  const { data: activityLog = [], isLoading } = useQuery<any[]>({ queryKey: ["/api/admin/activity-log"] });

  if (isLoading) return <div data-testid="loading-activity">Loading activity log...</div>;

  return (
    <div data-testid="panel-activity">
      <h2 className="text-2xl font-bold mb-6">Admin Activity Log</h2>
      <div className="space-y-2">
        {activityLog.map((entry: any) => (
          <Card key={entry.id} data-testid={`activity-${entry.id}`}>
            <CardContent className="pt-3 pb-3">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm font-medium">{entry.action}</p>
                  <p className="text-xs text-muted-foreground">
                    {entry.targetType && `${entry.targetType}: ${entry.targetId || 'N/A'}`}
                  </p>
                  {entry.details && (
                    <p className="text-xs text-muted-foreground mt-1">
                      {JSON.stringify(entry.details).substring(0, 100)}
                    </p>
                  )}
                </div>
                <p className="text-xs text-muted-foreground">{new Date(entry.createdAt).toLocaleString()}</p>
              </div>
            </CardContent>
          </Card>
        ))}
        {activityLog.length === 0 && <p className="text-muted-foreground text-center py-8">No activity recorded yet.</p>}
      </div>
    </div>
  );
}

function AnalyticsPanel() {
  const { toast } = useToast();

  const { data: eventStats, isLoading: loadingEvents } = useQuery<{
    totalEvents: number;
    uniqueUsers: number;
    topEvents: { eventType: string; count: number }[];
    last24h: number;
  }>({ queryKey: ["/api/admin/analytics/events"] });

  const { data: aiFeedback, isLoading: loadingFeedback } = useQuery<{
    totalFeedback: number;
    helpful: number;
    notHelpful: number;
    helpfulRate: number;
  }>({ queryKey: ["/api/admin/analytics/ai-feedback"] });

  const { data: conversion, isLoading: loadingConversion } = useQuery<{
    searches: number;
    bookings: number;
    completions: number;
    searchToBookRate: number;
    bookToCompleteRate: number;
  }>({ queryKey: ["/api/admin/analytics/conversion"] });

  const { data: insights = [], isLoading: loadingInsights } = useQuery<any[]>({
    queryKey: ["/api/admin/analytics/insights"],
  });

  const { data: safetyAlerts = [], isLoading: loadingSafety } = useQuery<any[]>({
    queryKey: ["/api/admin/analytics/safety-alerts"],
  });

  const refreshScoreCards = useMutation({
    mutationFn: async () => {
      await apiRequest("POST", "/api/admin/analytics/refresh-scorecards");
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/analytics/scorecards"] });
      toast({ title: "Scorecards refreshed" });
    },
    onError: () => {
      toast({ title: "Error refreshing scorecards", variant: "destructive" });
    },
  });

  const detectSafety = useMutation({
    mutationFn: async () => {
      await apiRequest("POST", "/api/admin/analytics/detect-safety-patterns");
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/analytics/safety-alerts"] });
      toast({ title: "Safety patterns analyzed" });
    },
    onError: () => {
      toast({ title: "Error detecting safety patterns", variant: "destructive" });
    },
  });

  const generateHeatmap = useMutation({
    mutationFn: async () => {
      await apiRequest("POST", "/api/admin/analytics/generate-demand-heatmap");
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/demand-heatmap"] });
      toast({ title: "Demand heatmap generated" });
    },
    onError: () => {
      toast({ title: "Error generating heatmap", variant: "destructive" });
    },
  });

  const generateFaq = useMutation({
    mutationFn: async () => {
      await apiRequest("POST", "/api/admin/analytics/generate-faq");
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/faq"] });
      toast({ title: "FAQ entries generated from AI conversations" });
    },
    onError: () => {
      toast({ title: "Error generating FAQ", variant: "destructive" });
    },
  });

  const resolveAlert = useMutation({
    mutationFn: async (alertId: number) => {
      await apiRequest("POST", `/api/admin/analytics/safety-alerts/${alertId}/resolve`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/analytics/safety-alerts"] });
      toast({ title: "Alert resolved" });
    },
  });

  const markInsightRead = useMutation({
    mutationFn: async (insightId: number) => {
      await apiRequest("POST", `/api/admin/analytics/insights/${insightId}/read`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/analytics/insights"] });
    },
  });

  const isLoading = loadingEvents || loadingFeedback || loadingConversion;

  return (
    <div data-testid="panel-analytics">
      <div className="flex items-center justify-between mb-6">
        <h2 className="text-2xl font-bold">Platform Analytics</h2>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        <Card data-testid="stat-total-events">
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Total Events</p>
                <p className="text-2xl font-bold mt-1">{isLoading ? '...' : eventStats?.totalEvents || 0}</p>
                <p className="text-xs text-muted-foreground">{eventStats?.last24h || 0} in last 24h</p>
              </div>
              <BarChart3 className="w-8 h-8 text-blue-600" />
            </div>
          </CardContent>
        </Card>
        <Card data-testid="stat-unique-users">
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Unique Users Tracked</p>
                <p className="text-2xl font-bold mt-1">{isLoading ? '...' : eventStats?.uniqueUsers || 0}</p>
              </div>
              <Users className="w-8 h-8 text-green-600" />
            </div>
          </CardContent>
        </Card>
        <Card data-testid="stat-ai-satisfaction">
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">AI Satisfaction</p>
                <p className="text-2xl font-bold mt-1">
                  {isLoading ? '...' : `${(aiFeedback?.helpfulRate || 0).toFixed(0)}%`}
                </p>
                <p className="text-xs text-muted-foreground">
                  {aiFeedback?.helpful || 0} <ThumbsUp className="w-3 h-3 inline" /> / {aiFeedback?.notHelpful || 0} <ThumbsDown className="w-3 h-3 inline" />
                </p>
              </div>
              <Brain className="w-8 h-8 text-blue-600" />
            </div>
          </CardContent>
        </Card>
        <Card data-testid="stat-conversion">
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Search → Book Rate</p>
                <p className="text-2xl font-bold mt-1">
                  {isLoading ? '...' : `${(conversion?.searchToBookRate || 0).toFixed(1)}%`}
                </p>
                <p className="text-xs text-muted-foreground">
                  Book → Complete: {(conversion?.bookToCompleteRate || 0).toFixed(1)}%
                </p>
              </div>
              <TrendingUp className="w-8 h-8 text-orange-600" />
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mb-6">
        <Card data-testid="card-conversion-funnel">
          <CardHeader>
            <CardTitle className="text-lg flex items-center gap-2">
              <TrendingUp className="w-5 h-5" /> Conversion Funnel
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-4">
              <div>
                <div className="flex justify-between text-sm mb-1">
                  <span>Ride Searches</span>
                  <span className="font-medium">{conversion?.searches || 0}</span>
                </div>
                <Progress value={100} className="h-3" />
              </div>
              <div>
                <div className="flex justify-between text-sm mb-1">
                  <span>Bookings</span>
                  <span className="font-medium">{conversion?.bookings || 0}</span>
                </div>
                <Progress value={conversion?.searchToBookRate || 0} className="h-3" />
              </div>
              <div>
                <div className="flex justify-between text-sm mb-1">
                  <span>Completions</span>
                  <span className="font-medium">{conversion?.completions || 0}</span>
                </div>
                <Progress value={conversion?.bookToCompleteRate || 0} className="h-3" />
              </div>
            </div>
          </CardContent>
        </Card>

        <Card data-testid="card-top-events">
          <CardHeader>
            <CardTitle className="text-lg flex items-center gap-2">
              <Zap className="w-5 h-5" /> Top Events
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-2">
              {eventStats?.topEvents?.slice(0, 8).map((evt) => (
                <div key={evt.eventType} className="flex justify-between items-center py-1 border-b border-border last:border-0">
                  <span className="text-sm">{evt.eventType.replace(/_/g, ' ')}</span>
                  <Badge variant="secondary">{evt.count}</Badge>
                </div>
              ))}
              {(!eventStats?.topEvents || eventStats.topEvents.length === 0) && (
                <p className="text-muted-foreground text-sm text-center py-4">No events tracked yet</p>
              )}
            </div>
          </CardContent>
        </Card>
      </div>

      <Card className="mb-6" data-testid="card-admin-actions">
        <CardHeader>
          <CardTitle className="text-lg flex items-center gap-2">
            <RefreshCw className="w-5 h-5" /> Analytics Actions
          </CardTitle>
          <CardDescription>Generate insights, refresh data, and detect patterns</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <Button
              variant="outline"
              onClick={() => refreshScoreCards.mutate()}
              disabled={refreshScoreCards.isPending}
              data-testid="btn-refresh-scorecards"
            >
              {refreshScoreCards.isPending ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <RefreshCw className="w-4 h-4 mr-2" />}
              Scorecards
            </Button>
            <Button
              variant="outline"
              onClick={() => detectSafety.mutate()}
              disabled={detectSafety.isPending}
              data-testid="btn-detect-safety"
            >
              {detectSafety.isPending ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <AlertCircle className="w-4 h-4 mr-2" />}
              Safety Scan
            </Button>
            <Button
              variant="outline"
              onClick={() => generateHeatmap.mutate()}
              disabled={generateHeatmap.isPending}
              data-testid="btn-generate-heatmap"
            >
              {generateHeatmap.isPending ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <MapPin className="w-4 h-4 mr-2" />}
              Heatmap
            </Button>
            <Button
              variant="outline"
              onClick={() => generateFaq.mutate()}
              disabled={generateFaq.isPending}
              data-testid="btn-generate-faq"
            >
              {generateFaq.isPending ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <BookOpen className="w-4 h-4 mr-2" />}
              Auto FAQ
            </Button>
          </div>
        </CardContent>
      </Card>

      {safetyAlerts.length > 0 && (
        <Card className="mb-6 border-red-200" data-testid="card-safety-alerts">
          <CardHeader>
            <CardTitle className="text-lg flex items-center gap-2 text-red-600">
              <AlertTriangle className="w-5 h-5" /> Safety Alerts ({safetyAlerts.filter((a: any) => !a.resolved).length} active)
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-3">
              {safetyAlerts.filter((a: any) => !a.resolved).slice(0, 10).map((alert: any) => (
                <div key={alert.id} className="flex items-start justify-between p-3 bg-red-50 rounded-lg border border-red-100" data-testid={`safety-alert-${alert.id}`}>
                  <div>
                    <p className="text-sm font-medium text-red-900">{alert.alertType?.replace(/_/g, ' ')}</p>
                    <p className="text-xs text-red-700 mt-1">{alert.description}</p>
                    <Badge variant="outline" className="mt-1 text-xs">
                      Severity: {alert.severity}
                    </Badge>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => resolveAlert.mutate(alert.id)}
                    data-testid={`btn-resolve-alert-${alert.id}`}
                  >
                    <CheckCircle className="w-4 h-4 text-green-600" />
                  </Button>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {insights.length > 0 && (
        <Card data-testid="card-insights">
          <CardHeader>
            <CardTitle className="text-lg flex items-center gap-2">
              <Brain className="w-5 h-5" /> Platform Insights
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-3">
              {insights.filter((i: any) => !i.isRead).slice(0, 10).map((insight: any) => (
                <div key={insight.id} className="flex items-start justify-between p-3 bg-blue-50 rounded-lg border border-blue-100" data-testid={`insight-${insight.id}`}>
                  <div>
                    <div className="flex items-center gap-2">
                      <Badge variant="secondary" className="text-xs">{insight.insightType?.replace(/_/g, ' ')}</Badge>
                      <Badge variant="outline" className="text-xs">Priority: {insight.priority}</Badge>
                    </div>
                    <p className="text-sm mt-2">{insight.description}</p>
                    {insight.suggestedAction && (
                      <p className="text-xs text-blue-700 mt-1">Suggested: {insight.suggestedAction}</p>
                    )}
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => markInsightRead.mutate(insight.id)}
                    data-testid={`btn-read-insight-${insight.id}`}
                  >
                    <Eye className="w-4 h-4" />
                  </Button>
                </div>
              ))}
              {insights.filter((i: any) => !i.isRead).length === 0 && (
                <p className="text-muted-foreground text-sm text-center py-4">All insights reviewed</p>
              )}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function AgentProposalsPanel() {
  const { toast } = useToast();
  const { data: proposals = [], isLoading } = useQuery<any[]>({
    queryKey: ["/api/admin/agent-proposals"],
    refetchInterval: 30000,
  });
  const { data: compliance = [] } = useQuery<any[]>({
    queryKey: ["/api/admin/compliance"],
  });

  const approve = useMutation({
    mutationFn: async (id: string) => {
      const res = await apiRequest("POST", `/api/admin/agent-proposals/${id}/approve`, {});
      return res.json();
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/agent-proposals"] });
      toast({ title: data.message || "Proposal applied" });
    },
  });

  const reject = useMutation({
    mutationFn: async (id: string) => {
      await apiRequest("POST", `/api/admin/agent-proposals/${id}/reject`, { note: "Rejected by admin" });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/agent-proposals"] });
      toast({ title: "Proposal rejected" });
    },
  });

  const scanCompliance = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/admin/compliance/scan");
      return res.json();
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/compliance"] });
      toast({ title: data.message || "Scan complete" });
    },
  });

  if (isLoading) return <div data-testid="loading-agents">Loading agent queue...</div>;

  return (
    <div data-testid="panel-agents" className="space-y-6">
      <div className="flex items-center justify-between">
        <h2 className="text-2xl font-bold">Agent Operations</h2>
        <Button onClick={() => scanCompliance.mutate()} disabled={scanCompliance.isPending} data-testid="btn-compliance-scan">
          {scanCompliance.isPending ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : <RefreshCw className="w-4 h-4 mr-2" />}
          Run compliance scan
        </Button>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Pending approvals (E3)</CardTitle>
          <CardDescription>Approve-and-apply workflow for agent-proposed actions</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {proposals.map((p) => (
            <div key={p.id} className="border rounded-lg p-3 flex flex-col md:flex-row md:items-center gap-3" data-testid={`proposal-${p.id}`}>
              <div className="flex-1 min-w-0">
                <p className="font-semibold text-sm">{p.agent} · {p.action}</p>
                <p className="text-xs text-muted-foreground truncate">{p.reasoning}</p>
              </div>
              <div className="flex gap-2">
                <Button size="sm" onClick={() => approve.mutate(p.id)} disabled={approve.isPending} data-testid={`btn-approve-${p.id}`}>
                  <CheckCircle className="w-4 h-4 mr-1" /> Approve
                </Button>
                <Button size="sm" variant="outline" onClick={() => reject.mutate(p.id)} disabled={reject.isPending} data-testid={`btn-reject-${p.id}`}>
                  <XCircle className="w-4 h-4 mr-1" /> Reject
                </Button>
              </div>
            </div>
          ))}
          {proposals.length === 0 && (
            <p className="text-muted-foreground text-sm text-center py-6">No pending agent proposals</p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Compliance records (E2)</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="space-y-2 max-h-64 overflow-y-auto">
            {compliance.slice(0, 20).map((r) => (
              <div key={r.id} className="flex justify-between text-sm border-b py-1">
                <span>{r.recordType} · {r.driverId?.slice(0, 8)}…</span>
                <Badge variant={r.status === "on_file" ? "default" : "destructive"}>{r.status}</Badge>
              </div>
            ))}
            {compliance.length === 0 && (
              <p className="text-muted-foreground text-sm">Run a compliance scan to populate records.</p>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

function ResearchPanel() {
  const { toast } = useToast();
  const { data: summary, isLoading, refetch } = useQuery<{
    l4EventCount: number;
    recentL4Events: any[];
    transitAlertCount: number;
    evDriverCount: number;
    certificates: Array<{ id: string; certificateNumber: string; hasProvenance: boolean }>;
    greenBonusPerRide: number;
  }>({ queryKey: ["/api/admin/research/summary"] });

  const refreshTransit = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/admin/transit/refresh");
      return res.json();
    },
    onSuccess: (data) => {
      refetch();
      toast({ title: `Transit refreshed (${data.source})`, description: `${data.count} alerts cached` });
    },
    onError: () => toast({ title: "Transit refresh failed", variant: "destructive" }),
  });

  const hashAllCerts = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/admin/certificates/hash-all");
      return res.json();
    },
    onSuccess: (data) => {
      refetch();
      toast({ title: `Hashed ${data.hashed} certificates` });
    },
    onError: () => toast({ title: "Certificate hashing failed", variant: "destructive" }),
  });

  if (isLoading) return <div className="py-12 text-center">Loading research summary…</div>;

  return (
    <div className="space-y-6" data-testid="panel-research">
      <h2 className="text-2xl font-bold">Phase F — Research Lane</h2>
      <p className="text-muted-foreground text-sm">
        L4 readiness data, transit feeds, certificate provenance, and EV green bonus — no robotaxi promise.
      </p>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card>
          <CardContent className="pt-6">
            <p className="text-sm text-muted-foreground">L4 events logged</p>
            <p className="text-2xl font-bold">{summary?.l4EventCount ?? 0}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-6">
            <p className="text-sm text-muted-foreground">Transit alerts cached</p>
            <p className="text-2xl font-bold">{summary?.transitAlertCount ?? 0}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-6">
            <p className="text-sm text-muted-foreground">EV drivers enrolled</p>
            <p className="text-2xl font-bold">{summary?.evDriverCount ?? 0}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-6">
            <p className="text-sm text-muted-foreground">Green bonus / ride</p>
            <p className="text-2xl font-bold">${summary?.greenBonusPerRide?.toFixed(2) ?? "2.50"}</p>
          </CardContent>
        </Card>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle className="text-base flex items-center gap-2">
              <Train className="w-4 h-4" /> Transit feeds (F3)
            </CardTitle>
            <Button size="sm" variant="outline" onClick={() => refreshTransit.mutate()} disabled={refreshTransit.isPending}>
              {refreshTransit.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
            </Button>
          </CardHeader>
          <CardContent>
            <p className="text-xs text-muted-foreground mb-2">
              WMATA live when <code>WMATA_API_KEY</code> is set; seeded PG County alerts otherwise.
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle className="text-base flex items-center gap-2">
              <Zap className="w-4 h-4" /> Certificate provenance (F2)
            </CardTitle>
            <Button size="sm" variant="outline" onClick={() => hashAllCerts.mutate()} disabled={hashAllCerts.isPending}>
              Hash all active
            </Button>
          </CardHeader>
          <CardContent className="space-y-1 max-h-40 overflow-y-auto">
            {(summary?.certificates ?? []).map((c) => (
              <div key={c.id} className="flex justify-between text-sm border-b py-1">
                <span>{c.certificateNumber}</span>
                <Badge variant={c.hasProvenance ? "default" : "secondary"}>
                  {c.hasProvenance ? "SHA-256" : "pending"}
                </Badge>
              </div>
            ))}
            {(summary?.certificates?.length ?? 0) === 0 && (
              <p className="text-muted-foreground text-sm">No active share certificates.</p>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Recent L4 readiness events (F1)</CardTitle>
          <CardDescription>Waypoint quality and disengagement — research only</CardDescription>
        </CardHeader>
        <CardContent className="space-y-2 max-h-64 overflow-y-auto">
          {(summary?.recentL4Events ?? []).map((e) => (
            <div key={e.id} className="text-sm border-b py-1 flex justify-between gap-2">
              <span>
                <Badge variant="outline" className="mr-2">{e.eventType}</Badge>
                ride {e.rideId?.slice(0, 8)}…
              </span>
              <span className="text-muted-foreground shrink-0">
                {e.waypointQuality != null ? `q=${e.waypointQuality}` : ""}
              </span>
            </div>
          ))}
          {(summary?.recentL4Events?.length ?? 0) === 0 && (
            <p className="text-muted-foreground text-sm">No L4 events yet — logged during active ride GPS tracking.</p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

// ── Circuits: published weekly timetable (docs/CIRCUITS_LAUNCH_PLAN.md) ──────

interface CircuitRow {
  id: string;
  name: string;
  description: string | null;
  anchorName: string | null;
  pickup: { lat: number; lng: number; address: string };
  destination: { lat: number; lng: number; address: string };
  dayOfWeek: number;
  departureHour: number;
  departureMinute: number;
  seatCount: number;
  farePerSeat: string;
  cutoffHoursBefore: number;
  isActive: boolean;
}

interface CircuitFormState {
  name: string;
  anchorName: string;
  description: string;
  pickupAddress: string;
  pickupCoords: { lat: number; lng: number } | null;
  destinationAddress: string;
  destinationCoords: { lat: number; lng: number } | null;
  dayOfWeek: string;
  departureTime: string; // "HH:MM"
  seatCount: string;
  farePerSeat: string;
  cutoffHoursBefore: string;
}

const emptyCircuitForm: CircuitFormState = {
  name: "",
  anchorName: "",
  description: "",
  pickupAddress: "",
  pickupCoords: null,
  destinationAddress: "",
  destinationCoords: null,
  dayOfWeek: "0",
  departureTime: "09:00",
  seatCount: "3",
  farePerSeat: "6.00",
  cutoffHoursBefore: "12",
};

function circuitToForm(c: CircuitRow): CircuitFormState {
  return {
    name: c.name,
    anchorName: c.anchorName ?? "",
    description: c.description ?? "",
    pickupAddress: c.pickup.address,
    pickupCoords: { lat: c.pickup.lat, lng: c.pickup.lng },
    destinationAddress: c.destination.address,
    destinationCoords: { lat: c.destination.lat, lng: c.destination.lng },
    dayOfWeek: String(c.dayOfWeek),
    departureTime: `${String(c.departureHour).padStart(2, "0")}:${String(c.departureMinute).padStart(2, "0")}`,
    seatCount: String(c.seatCount),
    farePerSeat: c.farePerSeat,
    cutoffHoursBefore: String(c.cutoffHoursBefore),
  };
}

function CircuitsPanel() {
  const { toast } = useToast();
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<CircuitRow | null>(null);
  const [form, setForm] = useState<CircuitFormState>(emptyCircuitForm);

  const { data, isLoading } = useQuery<{ circuits: CircuitRow[] }>({
    queryKey: ["/api/admin/circuits"],
  });
  const circuits = data?.circuits ?? [];

  const openCreate = () => {
    setEditing(null);
    setForm(emptyCircuitForm);
    setFormOpen(true);
  };

  const openEdit = (c: CircuitRow) => {
    setEditing(c);
    setForm(circuitToForm(c));
    setFormOpen(true);
  };

  const save = useMutation({
    mutationFn: async () => {
      const [hourStr, minuteStr] = form.departureTime.split(":");
      const payload = {
        name: form.name.trim(),
        anchorName: form.anchorName.trim() || null,
        description: form.description.trim() || null,
        pickup: { ...form.pickupCoords!, address: form.pickupAddress.trim() },
        destination: { ...form.destinationCoords!, address: form.destinationAddress.trim() },
        dayOfWeek: parseInt(form.dayOfWeek, 10),
        departureHour: parseInt(hourStr, 10),
        departureMinute: parseInt(minuteStr, 10) || 0,
        seatCount: parseInt(form.seatCount, 10),
        farePerSeat: form.farePerSeat.trim(),
        cutoffHoursBefore: parseInt(form.cutoffHoursBefore, 10),
      };
      const res = editing
        ? await apiRequest("PATCH", `/api/admin/circuits/${editing.id}`, payload)
        : await apiRequest("POST", "/api/admin/circuits", payload);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/circuits"] });
      queryClient.invalidateQueries({ queryKey: ["/api/circuits"] });
      toast({ title: editing ? "Circuit updated" : "Circuit created" });
      setFormOpen(false);
    },
    onError: (err: any) => {
      toast({ title: "Save failed", description: String(err?.message ?? err), variant: "destructive" });
    },
  });

  const toggleActive = useMutation({
    mutationFn: async (c: CircuitRow) => {
      const res = await apiRequest("PATCH", `/api/admin/circuits/${c.id}`, { isActive: !c.isActive });
      return res.json();
    },
    onSuccess: (updated: CircuitRow) => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/circuits"] });
      queryClient.invalidateQueries({ queryKey: ["/api/circuits"] });
      toast({ title: updated.isActive ? "Circuit activated" : "Circuit deactivated" });
    },
  });

  const formValid =
    form.name.trim().length > 0 &&
    form.pickupCoords !== null &&
    form.destinationCoords !== null &&
    /^\d+(\.\d{1,2})?$/.test(form.farePerSeat.trim()) &&
    /^\d{2}:\d{2}$/.test(form.departureTime);

  if (isLoading) return <div data-testid="loading-circuits">Loading circuits...</div>;

  return (
    <div data-testid="panel-circuits" className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-2xl font-bold">Circuits</h2>
          <p className="text-sm text-muted-foreground">
            The published weekly timetable — guaranteed seats, no surge.
          </p>
        </div>
        <Button onClick={openCreate} data-testid="btn-new-circuit">
          <Plus className="w-4 h-4 mr-2" />
          New Circuit
        </Button>
      </div>

      {circuits.length === 0 ? (
        <Card>
          <CardContent className="pt-6 text-center text-muted-foreground">
            <Route className="w-10 h-10 mx-auto mb-3 opacity-40" />
            <p>No circuits yet. Create the first one — e.g. a Sunday church run or a 4:30am warehouse shift circuit.</p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {circuits.map((c) => (
            <Card key={c.id} className={c.isActive ? "" : "opacity-60"} data-testid={`circuit-${c.id}`}>
              <CardContent className="pt-4 pb-4">
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-semibold">{c.name}</span>
                      <Badge variant={c.isActive ? "default" : "secondary"}>
                        {c.isActive ? "Active" : "Inactive"}
                      </Badge>
                      {c.anchorName && <Badge variant="outline">{c.anchorName}</Badge>}
                    </div>
                    <p className="text-sm font-medium mt-1">{describeCircuitSchedule(c)}</p>
                    <p className="text-sm text-muted-foreground mt-1 truncate">
                      {c.pickup.address} → {c.destination.address}
                    </p>
                    <p className="text-xs text-muted-foreground mt-1">
                      {c.seatCount} seats · ${c.farePerSeat}/seat · booking closes {c.cutoffHoursBefore}h before
                    </p>
                  </div>
                  <div className="flex flex-col gap-2 shrink-0">
                    <Button size="sm" variant="outline" onClick={() => openEdit(c)} data-testid={`btn-edit-circuit-${c.id}`}>
                      <Pencil className="w-3 h-3 mr-1" />
                      Edit
                    </Button>
                    <Button
                      size="sm"
                      variant={c.isActive ? "ghost" : "default"}
                      onClick={() => toggleActive.mutate(c)}
                      disabled={toggleActive.isPending}
                      data-testid={`btn-toggle-circuit-${c.id}`}
                    >
                      {c.isActive ? "Deactivate" : "Activate"}
                    </Button>
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <Dialog open={formOpen} onOpenChange={setFormOpen}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editing ? "Edit Circuit" : "New Circuit"}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div>
              <label className="text-sm font-medium">Name</label>
              <Input
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="Sunday Church Circuit"
                data-testid="input-circuit-name"
              />
            </div>
            <div>
              <label className="text-sm font-medium">Anchor (org or facility)</label>
              <Input
                value={form.anchorName}
                onChange={(e) => setForm({ ...form, anchorName: e.target.value })}
                placeholder="First Baptist Church"
                data-testid="input-circuit-anchor"
              />
            </div>
            <div>
              <label className="text-sm font-medium">Pickup</label>
              <AddressAutocomplete
                value={form.pickupAddress}
                onChange={(v) => setForm({ ...form, pickupAddress: v, pickupCoords: null })}
                onSelect={(s: AddressSuggestion) =>
                  setForm({ ...form, pickupAddress: s.label, pickupCoords: { lat: s.lat, lng: s.lng } })
                }
                placeholder="Largo Town Center"
                data-testid="input-circuit-pickup"
              />
            </div>
            <div>
              <label className="text-sm font-medium">Destination</label>
              <AddressAutocomplete
                value={form.destinationAddress}
                onChange={(v) => setForm({ ...form, destinationAddress: v, destinationCoords: null })}
                onSelect={(s: AddressSuggestion) =>
                  setForm({ ...form, destinationAddress: s.label, destinationCoords: { lat: s.lat, lng: s.lng } })
                }
                placeholder="Destination address"
                data-testid="input-circuit-destination"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-sm font-medium">Day</label>
                <Select value={form.dayOfWeek} onValueChange={(v) => setForm({ ...form, dayOfWeek: v })}>
                  <SelectTrigger data-testid="select-circuit-day">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {DAY_NAMES.map((d, i) => (
                      <SelectItem key={d} value={String(i)}>{d}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <label className="text-sm font-medium">Departure</label>
                <Input
                  type="time"
                  value={form.departureTime}
                  onChange={(e) => setForm({ ...form, departureTime: e.target.value })}
                  data-testid="input-circuit-time"
                />
              </div>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="text-sm font-medium">Seats</label>
                <Input
                  type="number"
                  min={1}
                  max={8}
                  value={form.seatCount}
                  onChange={(e) => setForm({ ...form, seatCount: e.target.value })}
                  data-testid="input-circuit-seats"
                />
              </div>
              <div>
                <label className="text-sm font-medium">Fare/seat ($)</label>
                <Input
                  value={form.farePerSeat}
                  onChange={(e) => setForm({ ...form, farePerSeat: e.target.value })}
                  placeholder="6.00"
                  data-testid="input-circuit-fare"
                />
              </div>
              <div>
                <label className="text-sm font-medium">Cutoff (h)</label>
                <Input
                  type="number"
                  min={0}
                  max={72}
                  value={form.cutoffHoursBefore}
                  onChange={(e) => setForm({ ...form, cutoffHoursBefore: e.target.value })}
                  data-testid="input-circuit-cutoff"
                />
              </div>
            </div>
            <div>
              <label className="text-sm font-medium">Description (optional)</label>
              <Textarea
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                placeholder="Notes riders should see — meeting spot, return run, etc."
                rows={2}
                data-testid="input-circuit-description"
              />
            </div>
            {!formValid && (form.pickupAddress || form.destinationAddress) && (
              <p className="text-xs text-muted-foreground">
                Pick pickup and destination from the address suggestions so exact coordinates are set.
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setFormOpen(false)} data-testid="btn-cancel-circuit">
                Cancel
              </Button>
              <Button onClick={() => save.mutate()} disabled={!formValid || save.isPending} data-testid="btn-save-circuit">
                {save.isPending && <Loader2 className="w-4 h-4 animate-spin mr-2" />}
                {editing ? "Save changes" : "Create circuit"}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
