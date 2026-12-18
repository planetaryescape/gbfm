import { Body, Container, Heading, Html, Preview, Text } from '@react-email/components'

import { EmailHead } from './email-head'
import { EmailHeader } from './email-header'
import { emailTheme } from './theme'

export const ListeningSignInEmail = ({ code }: { readonly code: string }) => (
  <Html>
    <EmailHead />
    <Preview>Your goosebumps.fm sign-in code</Preview>
    <Body style={{ backgroundColor: emailTheme.colors.mono.page }}>
      <Container style={{ color: emailTheme.colors.mono.white, padding: '32px 24px' }}>
        <EmailHeader tagline='sign in' />
        <Heading>Sign in to goosebumps.fm</Heading>
        <Text>Enter this code in the tab where you started connecting the Listening Room.</Text>
        <Text style={{ fontSize: '28px', letterSpacing: '0.15em' }}>{code}</Text>
        <Text>
          This code expires in five minutes and works once. If you didn’t request it, ignore this
          email.
        </Text>
      </Container>
    </Body>
  </Html>
)

export default ListeningSignInEmail
