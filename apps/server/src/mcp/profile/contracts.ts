import { Schema } from 'effect'

import { EndpointIdentity } from '../contracts'

const SocialLinkPlatform = Schema.Literals([
  'bandcamp',
  'substack',
  'soundcloud',
  'instagram',
  'twitter',
  'tiktok',
])

const SocialLinkUrl = Schema.String.check(
  Schema.isMaxLength(2048),
  Schema.isPattern(/^https?:\/\/.+/i),
)

const SocialLinkPosition = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10_000 }))

export const OwnSocialLink = Schema.Struct({
  platform: SocialLinkPlatform,
  url: Schema.String.check(Schema.isMaxLength(65_536)),
  position: SocialLinkPosition,
})

export const ReplaceMySocialLinksInput = Schema.Struct({
  links: Schema.Array(
    Schema.Struct({
      platform: SocialLinkPlatform,
      url: SocialLinkUrl,
      position: SocialLinkPosition,
    }),
  ).check(
    Schema.isMaxLength(50),
    Schema.makeFilter(
      (links) =>
        new Set(links.map((link) => link.position)).size === links.length ||
        'Social link positions must be unique',
    ),
  ),
})

const ProfileLogo = Schema.String.check(Schema.isMaxLength(2048))

export const OwnProfile = Schema.Struct({
  id: Schema.NonEmptyString.check(Schema.isMaxLength(200)),
  name: Schema.String,
  email: Schema.String,
  emailVerified: Schema.Boolean,
  image: Schema.NullOr(ProfileLogo),
  username: Schema.NullOr(Schema.String),
  bio: Schema.NullOr(Schema.String),
  avatarUrl: Schema.NullOr(ProfileLogo),
  verified: Schema.Boolean,
  socialLinks: Schema.Array(OwnSocialLink).check(Schema.isMaxLength(50)),
})

export const MyProfileResult = Schema.Struct({
  endpoint: EndpointIdentity,
  profile: OwnProfile,
})

export const UpdateMyProfileInput = Schema.Struct({
  username: Schema.optionalKey(Schema.NonEmptyString.check(Schema.isMaxLength(100))),
  bio: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(500))),
  image: Schema.optionalKey(ProfileLogo),
}).check(
  Schema.makeFilter(
    (input) => input.username !== undefined || input.bio !== undefined || input.image !== undefined,
  ),
)

export const MySocialLinksResult = Schema.Struct({
  endpoint: EndpointIdentity,
  socialLinks: Schema.Array(OwnSocialLink).check(Schema.isMaxLength(50)),
})

const EmailPreference = Schema.Boolean

export const OwnEmailPreferences = Schema.Struct({
  mixReleaseEnabled: EmailPreference,
  promotionalEnabled: EmailPreference,
  systemEnabled: EmailPreference,
  globalUnsubscribe: EmailPreference,
  createdAt: Schema.String,
  updatedAt: Schema.String,
})

export const MyEmailPreferencesResult = Schema.Struct({
  endpoint: EndpointIdentity,
  preferences: OwnEmailPreferences,
})

export const UpdateMyEmailPreferencesInput = Schema.Struct({
  mixReleaseEnabled: Schema.optionalKey(EmailPreference),
  promotionalEnabled: Schema.optionalKey(EmailPreference),
  systemEnabled: Schema.optionalKey(EmailPreference),
  globalUnsubscribe: Schema.optionalKey(EmailPreference),
}).check(
  Schema.makeFilter(
    (input) =>
      input.mixReleaseEnabled !== undefined ||
      input.promotionalEnabled !== undefined ||
      input.systemEnabled !== undefined ||
      input.globalUnsubscribe !== undefined,
  ),
)
