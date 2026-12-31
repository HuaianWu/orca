import { app } from 'electron'
import type { UpdateCheckRun } from '../checks/update-check-run'
import type { TeamUpdateRules } from '../lifecycle/team-update-rules'
import { UpdaterCodedError } from '../lifecycle/updater-coded-error'
import type { UpdaterSettings } from '../lifecycle/updater-settings'
import { ReleaseFeedPreflightError } from '../lifecycle/updater-state'
import type { UpdateCheckVariant } from '../lifecycle/updater-types'
import type { UpdateFeed } from './update-feed'
import { holdForDaemonProtocol } from './updater-daemon-protocol-hold'
import { resolveHostPinnedRemoteTarget } from './updater-pinned-remote-target'
import { managesUpdates } from './updater-release-policy'
import { getReleaseDownloadUrl } from './updater-release-readiness'

/** Picks the release a check looks at and pins the feed to its tag. */
export class ReleaseFeedPin {
  constructor(
    private readonly updater: {
      settings: UpdaterSettings
      feed: UpdateFeed
      check: UpdateCheckRun
      teamRules: TeamUpdateRules
    }
  ) {}

  setIgnoreDelayOnce(_ignoreDelay: boolean): void {
    // Custom fork feed does not apply release delay gating.
  }

  async pinDefault(_variant: UpdateCheckVariant = 'default'): Promise<'ready' | 'not-available'> {
    // Custom fork release feed: point directly at Alist unsigned update mount.
    this.updater.feed.pointAt('https://alist.kangshuai.biz/d/orca-updates')
    return 'ready'
  }

  /** Pin an exact release tag requested by a paired client; probes only that tag's manifest once. */
  async pinRemoteTarget(
    attemptId: number,
    rawTag: string,
    variant: UpdateCheckVariant
  ): Promise<'ready' | 'not-available'> {
    const { settings, feed, check, teamRules } = this.updater
    const currentVersion = app.getVersion()
    const team = settings.teamPolicy()
    const result = await resolveHostPinnedRemoteTarget({
      rawTag,
      currentVersion,
      variant,
      team,
      includePrereleaseActive: feed.includePrerelease,
      memberChannel: settings.memberChannel(),
      getUpdateDelayDays: settings.updateDelayDays,
      isStillActive: () => check.attempts.isActive(attemptId)
    })
    if (result.kind === 'invalid-tag') {
      throw new UpdaterCodedError('invalidReleaseTag', { tag: result.tag })
    }
    if (result.kind === 'not-available') {
      check.recordDelayedUpdate(result.delayedUpdate)
      return 'not-available'
    }
    if (result.kind === 'not-ready') {
      throw new ReleaseFeedPreflightError(
        'release-not-ready',
        result.channel,
        'Latest release artifacts are not ready'
      )
    }
    if (result.kind === 'unavailable') {
      throw new ReleaseFeedPreflightError(
        'manifest-unavailable',
        variant,
        'Unable to find latest version on GitHub'
      )
    }
    if (result.kind === 'daemon-protocol-held') {
      return holdForDaemonProtocol(result.tag, currentVersion)
    }
    check.recordDelayedUpdate(result.delayedUpdate)
    if (managesUpdates(team)) {
      feed.applyTeamChannel(team, result.includePrerelease)
    } else if (result.includePrerelease) {
      feed.allowPrereleaseManifests()
    }
    check.clearFeedFallbacks()
    const url = getReleaseDownloadUrl(result.tag)
    console.info(
      `[updater] remote pinned target feed: current=${currentVersion} tag=${result.tag} → ${url}`
    )
    teamRules.pinApprovedFeed(url, team, [result.tag])
    return 'ready'
  }
}
