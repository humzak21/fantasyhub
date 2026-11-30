import React, { useState, useEffect } from 'react'
import PageHeader from '../layout/PageHeader.jsx'
import { EmptyState } from '../ui/empty-state'
import { useAuth } from '../../contexts/AuthContext.jsx'
import { useViewer } from '../../contexts/ViewerContext.jsx'
import { supabase } from '../../../services/supabaseClient.js'
import { useSeasons, useActiveSeason, useLeagueMutations, useMemberApprovals, countPendingApprovals } from '../../../hooks/queries/index.js'
import { getDb } from '../../../services/db/index.js'
import { Button } from '../ui/button'
import { Input } from '../ui/input'
import { Label } from '../ui/label'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../ui/card'
import { Alert, AlertDescription } from '../ui/alert'
import { Badge } from '../ui/badge'
import { User, Save, CheckCircle, AlertCircle, Settings as SettingsIcon, Database, Download, Wrench, AlertTriangle, ShieldCheck, UserCheck, KeyRound, Workflow, Crown, Link2, Repeat2, MessagesSquare } from 'lucide-react'
import SeasonManager from '../admin/SeasonManager.jsx'
import LeagueRolesManager from '../admin/LeagueRolesManager.jsx'
import LeagueAdminsManager from '../admin/LeagueAdminsManager.jsx'
import AutosubSettings from '../admin/AutosubSettings.jsx'
import LeagueChatSettings from '../admin/LeagueChatSettings.jsx'
import FranchiseAccountsManager from '../admin/FranchiseAccountsManager.jsx'
import MemberApprovalsManager from '../admin/MemberApprovalsManager.jsx'
import AutomationsDashboard, { ColourKey } from '../admin/AutomationsDashboard.jsx'
import { useAutomationReport } from '../admin/automations/useAutomationReport.js'
import ApprovalPendingNotice from './ApprovalPendingNotice.jsx'
import ChangePasswordForm from './ChangePasswordForm.jsx'
import NotificationsCard from './NotificationsCard.jsx'
import ScheduleImportHistory from '../schedule/ScheduleImportHistory.jsx'

export const UserSettingsPage = () => {
  const { user, updatePassword } = useAuth()
  // Admin is a `league_admins` row asked of the database, so it comes from
  // the viewer, not the session.
  const { isAdmin } = useViewer()
  const [displayName, setDisplayName] = useState('')
  const [loading, setLoading] = useState(false)
  const [message, setMessage] = useState({ type: '', text: '' })
  const [hasChanges, setHasChanges] = useState(false)
  const [activeSettingsTab, setActiveSettingsTab] = useState('profile')
  const [shouldCrash, setShouldCrash] = useState(false)

  // Fantasy data for admin settings
  const { data: seasons = [], isLoading: seasonsLoading } = useSeasons()
  const { data: activeSeason } = useActiveSeason()
  const seasonMutations = useLeagueMutations(activeSeason?.id ?? null)

  // The sidebar badge. Same query the Approvals panel reads, so it costs
  // nothing extra; disabled (and empty) for anyone but the admin.
  const { data: approvalRows = [] } = useMemberApprovals({ enabled: isAdmin })
  const pendingApprovals = countPendingApprovals(approvalRows)

  // The Automations badge: how many recommendations need a person. Same
  // queries the panel reads, so opening it costs nothing extra; disabled for
  // anyone but the admin.
  const { attention: automationAttention } = useAutomationReport({ enabled: isAdmin })

  const dataLoading =
    seasonsLoading ||
    seasonMutations.createSeason.isPending ||
    seasonMutations.setActiveSeason.isPending ||
    seasonMutations.deleteSeason.isPending

  // `copyTeamsFromSeasonId`: undefined carries the previous season's teams
  // forward, null creates an empty season. Resolves in `services/db/seasons.js`.
  const handleCreateSeason = (year, name, leagueSize, regularSeasonWeeks, playoffWeeks, copyTeamsFromSeasonId, startDate) =>
    seasonMutations.createSeason.mutateAsync({
      year,
      name,
      leagueSize,
      regularSeasonWeeks,
      playoffWeeks,
      copyTeamsFromSeasonId,
      startDate,
    })

  const handleSetActiveSeason = (seasonId) =>
    seasonMutations.setActiveSeason.mutateAsync(seasonId)

  const handleFinalizeSeason = (seasonId, { dryRun = false } = {}) =>
    seasonMutations.finalizeSeason.mutateAsync({ seasonId, dryRun })

  const handleDeleteSeason = (seasonId) => seasonMutations.deleteSeason.mutateAsync(seasonId)

  const handleSetLeagueSize = (seasonId, leagueSize) =>
    seasonMutations.setLeagueSize.mutateAsync({ seasonId, leagueSize })

  const handleExportSeason = (seasonId) => getDb().seasons.exportSeasonData(seasonId)

  // Season import was never implemented — the old hook's `importSeason` threw
  // 'Import functionality needs to be implemented for Supabase' on every call.
  // Passing null hides the form instead of offering a button that always fails.
  const handleImportSeason = null

  // Initialize display name from user metadata
  useEffect(() => {
    if (user) {
      const currentDisplayName = user.user_metadata?.full_name || user.user_metadata?.name || ''
      setDisplayName(currentDisplayName)
      setHasChanges(false)
    }
  }, [user])

  // Clear message after a few seconds
  useEffect(() => {
    if (message.text) {
      const timer = setTimeout(() => {
        setMessage({ type: '', text: '' })
      }, 4000)
      return () => clearTimeout(timer)
    }
  }, [message])

  const handleDisplayNameChange = (value) => {
    setDisplayName(value)
    const currentDisplayName = user?.user_metadata?.full_name || user?.user_metadata?.name || ''
    setHasChanges(value.trim() !== currentDisplayName)
    setMessage({ type: '', text: '' })
  }

  const handleSave = async (e) => {
    e.preventDefault()
    if (!displayName.trim()) {
      setMessage({ type: 'error', text: 'Full name cannot be empty' })
      return
    }

    setLoading(true)
    setMessage({ type: '', text: '' })

    try {
      const { error } = await supabase.auth.updateUser({
        data: {
          full_name: displayName.trim(),
          name: displayName.trim() // Keep both for backwards compatibility
        }
      })

      if (error) {
        throw error
      }

      setMessage({
        type: 'success',
        text: 'Full name updated successfully! This will help match you with your team in the league.'
      })
      setHasChanges(false)
    } catch (err) {
      setMessage({
        type: 'error',
        text: err.message || 'Failed to update full name. Please try again.'
      })
    } finally {
      setLoading(false)
    }
  }

  // The password card reports through the same banner as the name form.
  // `updatePassword` also signs out every other session, and says whether
  // that half succeeded; a member who just lost a phone needs to know.
  const handleChangePassword = async (password) => {
    const result = await updatePassword(password)
    if (result.success) {
      setMessage({
        type: 'success',
        text: result.othersSignedOut
          ? 'Password updated. Every other device has been signed out.'
          : 'Password updated. Other devices could not be signed out just now.'
      })
    }
    return result
  }

  // Trigger crash for testing error boundaries (admin only)
  if (shouldCrash) {
    throw new Error('Admin triggered test error for error boundary verification')
  }

  // The shell's route guard sends a signed-out viewer to the default tab
  // before this renders, so this is a fallback for the moment a session
  // ends while the page is open, not a page anyone is sent to.
  if (!user) {
    return (
      <Card>
        <CardContent className="p-0">
          <EmptyState
            icon={SettingsIcon}
            title="Sign in to open settings"
            description="Your profile and password live here once you are signed in."
          />
        </CardContent>
      </Card>
    )
  }

  // A tab, not a page. This used to mount outside the shell with its own
  // header row and a Back button — leaving meant the browser's history, and
  // the week control and nav were gone while you were here. The shell now
  // supplies both, and this renders inside its `main` like every other tab.
  return (
    <div>
      <PageHeader
        icon={SettingsIcon}
        title="Settings"
        description={
          isAdmin
            ? 'Your profile, and the controls that run the league.'
            : 'Your profile and password.'
        }
      />

      {/* Section list on the left at a fixed width; the panel takes the
          rest. A third-of-the-page sidebar read fine at the old 896px
          cap but not across a full-width tab. */}
      <div className="grid gap-6 md:grid-cols-[14rem_minmax(0,1fr)]">
          {/* Sidebar Navigation */}
          <div className="space-y-4">
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-lg">Sections</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                <Button
                  variant={activeSettingsTab === 'profile' ? 'default' : 'ghost'}
                  className="w-full justify-start"
                  onClick={() => setActiveSettingsTab('profile')}
                >
                  <User className="mr-2 h-4 w-4" />
                  Profile
                </Button>

                {isAdmin && (
                  <>
                    <Button
                      variant={activeSettingsTab === 'seasons' ? 'default' : 'ghost'}
                      className="w-full justify-start"
                      onClick={() => setActiveSettingsTab('seasons')}
                    >
                      <Database className="mr-2 h-4 w-4" />
                      Seasons
                    </Button>

                    <Button
                      variant={activeSettingsTab === 'import' ? 'default' : 'ghost'}
                      className="w-full justify-start"
                      onClick={() => setActiveSettingsTab('import')}
                    >
                      <Download className="mr-2 h-4 w-4" />
                      ESPN Imports
                    </Button>

                    <Button
                      variant={activeSettingsTab === 'roles' ? 'default' : 'ghost'}
                      className="w-full justify-start"
                      onClick={() => setActiveSettingsTab('roles')}
                    >
                      <ShieldCheck className="mr-2 h-4 w-4" />
                      Roles
                    </Button>

                    <Button
                      variant={activeSettingsTab === 'admins' ? 'default' : 'ghost'}
                      className="w-full justify-start"
                      onClick={() => setActiveSettingsTab('admins')}
                    >
                      <Crown className="mr-2 h-4 w-4" />
                      Admins
                    </Button>

                    <Button
                      variant={activeSettingsTab === 'autosubs' ? 'default' : 'ghost'}
                      className="w-full justify-start"
                      onClick={() => setActiveSettingsTab('autosubs')}
                    >
                      <Repeat2 className="mr-2 h-4 w-4" />
                      Autosubs
                    </Button>

                    <Button
                      variant={activeSettingsTab === 'league-chat' ? 'default' : 'ghost'}
                      className="w-full justify-start"
                      onClick={() => setActiveSettingsTab('league-chat')}
                    >
                      <MessagesSquare className="mr-2 h-4 w-4" />
                      League chat
                    </Button>

                    <Button
                      variant={activeSettingsTab === 'franchises' ? 'default' : 'ghost'}
                      className="w-full justify-start"
                      onClick={() => setActiveSettingsTab('franchises')}
                    >
                      <Link2 className="mr-2 h-4 w-4" />
                      Franchises
                    </Button>

                    <Button
                      variant={activeSettingsTab === 'approvals' ? 'default' : 'ghost'}
                      className="w-full justify-start"
                      onClick={() => setActiveSettingsTab('approvals')}
                    >
                      <UserCheck className="mr-2 h-4 w-4" />
                      Approvals
                      {pendingApprovals > 0 && (
                        <Badge variant="warning" className="ml-auto">
                          {pendingApprovals}
                        </Badge>
                      )}
                    </Button>

                    <Button
                      variant={activeSettingsTab === 'automations' ? 'default' : 'ghost'}
                      className="w-full justify-start"
                      onClick={() => setActiveSettingsTab('automations')}
                    >
                      <Workflow className="mr-2 h-4 w-4" />
                      Automations
                      {automationAttention > 0 && (
                        <Badge variant="warning" className="ml-auto">
                          {automationAttention}
                        </Badge>
                      )}
                    </Button>

                    <Button
                      variant={activeSettingsTab === 'testing' ? 'default' : 'ghost'}
                      className="w-full justify-start"
                      onClick={() => setActiveSettingsTab('testing')}
                    >
                      <Wrench className="mr-2 h-4 w-4" />
                      Testing Tools
                    </Button>
                  </>
                )}
              </CardContent>
            </Card>

            {/* The automation dashboard's colour key lives beside it, under
                the section list, so the legend is in view while reading the
                page without taking the first card's place. */}
            {activeSettingsTab === 'automations' && isAdmin && <ColourKey />}
          </div>

          {/* Main Settings Panel */}
          <div className="min-w-0 space-y-6">
            {/* Renders only for a signed-in account the admin has not approved. */}
            <ApprovalPendingNotice />

            {/* Profile Settings */}
            {activeSettingsTab === 'profile' && (
            <>
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <User className="h-5 w-5" />
                  Profile Information
                </CardTitle>
                <CardDescription>
                  Update your profile information. Your full name helps us match you with your team in the league.
                </CardDescription>
              </CardHeader>

              <CardContent className="space-y-6">
                <form onSubmit={handleSave} className="space-y-4">
                  <div className="space-y-2">
                    <Label htmlFor="displayName">
                      Full Name <span className="text-sm text-muted-foreground">(First Last)</span>
                    </Label>
                    <Input
                      id="displayName"
                      type="text"
                      placeholder="Enter your full name (e.g., John Smith)"
                      value={displayName}
                      onChange={(e) => handleDisplayNameChange(e.target.value)}
                      className="max-w-md"
                    />
                    <p className="text-sm text-muted-foreground">
                      We use your full name to match you with your team in the league and reveal all league information. Please use your real name as it appears in your fantasy league, I cannot manually do this for you (or else I would've).
                    </p>
                  </div>

                  <div className="space-y-2">
                    <Label>Email Address</Label>
                    <Input
                      type="email"
                      value={user?.email || ''}
                      disabled
                      className="max-w-md bg-muted text-muted-foreground"
                    />
                    <p className="text-sm text-muted-foreground">
                      Email cannot be changed from here. Contact support if you need to update your email.
                    </p>
                  </div>

                  {message.text && (
                    <Alert className={`max-w-md ${message.type === 'error' ? 'border-red-200 bg-red-50' : 'border-green-200 bg-green-50'}`}>
                      <div className="flex items-center gap-2">
                        {message.type === 'error' ? (
                          <AlertCircle className="h-4 w-4 text-red-500" />
                        ) : (
                          <CheckCircle className="h-4 w-4 text-green-500" />
                        )}
                        <AlertDescription className={message.type === 'error' ? 'text-red-700' : 'text-green-700'}>
                          {message.text}
                        </AlertDescription>
                      </div>
                    </Alert>
                  )}

                  <div className="flex gap-3 pt-2">
                    <Button
                      type="submit"
                      disabled={loading || !hasChanges}
                      className="flex items-center gap-2"
                    >
                      <Save className="h-4 w-4" />
                      {loading ? 'Saving...' : 'Save Changes'}
                    </Button>
                    {hasChanges && (
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => {
                          const currentDisplayName = user?.user_metadata?.full_name || user?.user_metadata?.name || ''
                          setDisplayName(currentDisplayName)
                          setHasChanges(false)
                          setMessage({ type: '', text: '' })
                        }}
                      >
                        Cancel
                      </Button>
                    )}
                  </div>
                </form>
              </CardContent>
            </Card>

            {/* Push notifications. Per device, and on an iPhone only in the
                Home Screen app; see src/utils/pushNotifications.js. */}
            <NotificationsCard />

            {/* Password. Before 2026-09-04 the only way to change one was
                the reset link, which signed you in and then offered nothing
                to change it with. */}
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <KeyRound className="h-5 w-5" />
                  Password
                </CardTitle>
                <CardDescription>
                  Choose a new password. Saving it signs out every other device
                  you are logged in on, so this is also the fix for a lost phone.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <ChangePasswordForm
                  onSubmit={handleChangePassword}
                  submitLabel="Update password"
                  busyLabel="Updating…"
                  className="max-w-md"
                />
              </CardContent>
            </Card>

            {/* Account Information */}
            <Card>
              <CardHeader>
                <CardTitle>Account Information</CardTitle>
                <CardDescription>
                  View your account details and status.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid grid-cols-2 gap-4 text-sm">
                  <div>
                    <p className="font-medium text-muted-foreground">Account Created</p>
                    <p>{user?.created_at ? new Date(user.created_at).toLocaleDateString() : 'N/A'}</p>
                  </div>
                  <div>
                    <p className="font-medium text-muted-foreground">Last Sign In</p>
                    <p>{user?.last_sign_in_at ? new Date(user.last_sign_in_at).toLocaleDateString() : 'N/A'}</p>
                  </div>
                  <div>
                    <p className="font-medium text-muted-foreground">Email Verified</p>
                    <p>{user?.email_confirmed_at ? 'Yes' : 'No'}</p>
                  </div>
                  <div>
                    <p className="font-medium text-muted-foreground">User ID</p>
                    <p className="font-mono text-xs">{user?.id?.slice(0, 8)}...</p>
                  </div>
                </div>
              </CardContent>
            </Card>
            </>
            )}

            {/* Seasons Management */}
            {activeSettingsTab === 'seasons' && isAdmin && (
              <SeasonManager
                seasons={seasons}
                activeSeason={activeSeason}
                onCreateSeason={handleCreateSeason}
                onSetActiveSeason={handleSetActiveSeason}
                onDeleteSeason={handleDeleteSeason}
                onFinalizeSeason={handleFinalizeSeason}
                onSetLeagueSize={handleSetLeagueSize}
                onExportSeason={handleExportSeason}
                onImportSeason={handleImportSeason}
                loading={dataLoading}
                isAuthenticated={isAdmin}
              />
            )}

            {/* ESPN import log */}
            {activeSettingsTab === 'import' && isAdmin && (
              <ScheduleImportHistory />
            )}

            {/* Role assignment. The `isAdmin` here is the affordance; the
                boundary is RLS on `league_roles` plus the guard inside
                `list_league_members()`. */}
            {activeSettingsTab === 'roles' && isAdmin && (
              <LeagueRolesManager />
            )}

            {/* The season's autosub switches. `isAdmin` is the affordance;
                `seasons` is `is_admin()`-write. */}
            {activeSettingsTab === 'autosubs' && isAdmin && (
              <AutosubSettings />
            )}

            {/* Which Claude model the league chat asks, for everyone.
                `isAdmin` is the affordance; `league_chat_settings` is
                `is_admin()`-write. */}
            {activeSettingsTab === 'league-chat' && isAdmin && (
              <LeagueChatSettings />
            )}

            {/* Who the admins are. `isAdmin` is the affordance; the boundary
                is the guard inside `list_league_admins()` and
                `set_league_admin()`, which also refuse a self-revoke and the
                revoke that would leave the league without an admin. */}
            {activeSettingsTab === 'admins' && isAdmin && (
              <LeagueAdminsManager />
            )}

            {/* Which account can edit which franchise's profile. `isAdmin` is
                the affordance; the boundary is `set_franchise_account()`. */}
            {activeSettingsTab === 'franchises' && isAdmin && (
              <FranchiseAccountsManager />
            )}

            {/* The approval queue. `isAdmin` is the affordance; the boundary
                is the `is_admin()` guard inside `list_member_approvals()`,
                `set_member_approval()` and `delete_member_account()`. */}
            {activeSettingsTab === 'approvals' && isAdmin && (
              <MemberApprovalsManager />
            )}

            {/* The automation dashboard. `isAdmin` is the affordance; the
                hooks behind it are disabled for anyone else, and the log it
                reads is written only by the GitHub Actions jobs. */}
            {activeSettingsTab === 'automations' && isAdmin && (
              <AutomationsDashboard />
            )}

            {/* Testing Tools - Admin Only */}
            {activeSettingsTab === 'testing' && isAdmin && (
              <Card className="border-orange-300">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Wrench className="h-5 w-5 text-orange-600" />
                    Testing Tools
                  </CardTitle>
                  <CardDescription>
                    Admin tools for testing application functionality and error handling.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-6">
                  {/* Error Boundary Testing */}
                  <div className="space-y-4">
                    <div className="flex items-start gap-3">
                      <AlertTriangle className="h-5 w-5 text-orange-600 mt-0.5" />
                      <div className="flex-1">
                        <h3 className="font-semibold text-foreground mb-1">Error Boundary Test</h3>
                        <p className="text-sm text-muted-foreground mb-3">
                          Test the error boundary implementation by triggering a controlled crash. 
                          This will verify that error boundaries are working correctly and displaying 
                          the fallback UI with the red refresh button.
                        </p>
                        
                        <div className="bg-orange-50 border border-orange-200 rounded-lg p-4 mb-4">
                          <p className="text-xs font-semibold text-orange-800 mb-2">
                            ⚠️ What happens when you click "Trigger Crash":
                          </p>
                          <ul className="text-xs text-orange-700 space-y-1 ml-4 list-disc">
                            <li>Component will throw an intentional error</li>
                            <li>Error boundary will catch it and display fallback UI</li>
                            <li>You'll see a generic error message with a red refresh button</li>
                            <li>Click the refresh button to reload and return to normal</li>
                          </ul>
                        </div>

                        <Button
                          onClick={() => setShouldCrash(true)}
                          variant="destructive"
                          className="w-full md:w-auto"
                        >
                          <AlertTriangle className="mr-2 h-4 w-4" />
                          Trigger Crash (Test Error Boundary)
                        </Button>
                      </div>
                    </div>
                  </div>

                  {/* Future Testing Tools */}
                  <div className="border-t pt-4">
                    <div className="text-sm text-muted-foreground italic">
                      Additional testing tools can be added here as needed.
                    </div>
                  </div>
                </CardContent>
              </Card>
            )}
          </div>
      </div>
    </div>
  )
}
