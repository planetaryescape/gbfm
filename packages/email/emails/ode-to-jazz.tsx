import {
  Body,
  Button,
  Container,
  Heading,
  Html,
  Img,
  Link,
  Preview,
  Section,
  Text,
} from '@react-email/components'

import { EmailHead } from './email-head'
import { styles } from './ode-to-jazz.styles'

interface OdeToJazzEmailProps {
  articleUrl?: string
  logoUrl: string
  unsubscribeUrl: string
}

export const odeToJazzSubject = 'An ode to jazz'

export function OdeToJazzEmail({
  articleUrl = 'https://goosebumps.fm/editorial/an-ode-to-jazz',
  logoUrl,
  unsubscribeUrl,
}: OdeToJazzEmailProps) {
  const sectionUrl = (at: string) => {
    const url = new URL(articleUrl)
    url.searchParams.set('at', at)

    return url.href
  }

  return (
    <Html lang='en'>
      <EmailHead />
      <Preview>
        My sister and Takunda sent me 15 tracks in half an hour. What would you add?
      </Preview>
      <Body style={styles.body}>
        <Container style={styles.container}>
          <Section style={styles.masthead}>
            <Link href='https://goosebumps.fm' aria-label='goosebumps.fm home'>
              <Img src={logoUrl} alt='goosebumps.fm' width='216' height='35' style={styles.logo} />
            </Link>
            <Heading style={styles.heading}>An ode to jazz</Heading>
          </Section>
          <Section style={styles.content}>
            <Text style={styles.greeting}>Greetings 🖖🏽</Text>
            <Text style={styles.paragraph}>
              I asked{' '}
              <Link href={sectionUrl('7.1')} style={styles.inlineLink}>
                my sister
              </Link>{' '}
              and{' '}
              <Link href={sectionUrl('7.2')} style={styles.inlineLink}>
                Takunda
              </Link>{' '}
              what they’d add to a piece I was writing about jazz. Within half an hour, they’d sent
              me 15 tracks.
            </Text>
            <Text style={styles.paragraph}>
              Jazz has quietly become such a big part of my life. I wanted to take a moment to
              appreciate the records I’ve lived with for years and the people I share them with.
            </Text>
            <Text style={styles.paragraph}>
              It felt right to start at home with{' '}
              <Link href={sectionUrl('1.1')} style={styles.inlineLink}>
                Tuku
              </Link>{' '}
              and{' '}
              <Link href={sectionUrl('1.2')} style={styles.inlineLink}>
                Mapfumo
              </Link>
              .
            </Text>
            <Text style={styles.paragraph}>
              Yussef Dayes might be the first person I remember looking at and thinking, “Wow, this
              guy makes jazz look cool.” Watch him on drums in{' '}
              <Link href={sectionUrl('2.2')} style={styles.inlineLink}>
                Yussef Kamaal’s Brownswood Basement session
              </Link>{' '}
              and you’ll see what I mean.
            </Text>
            <Text style={styles.paragraph}>
              If you’re more into{' '}
              <Link href={sectionUrl('4.1')} style={styles.inlineLink}>
                hip-hop
              </Link>{' '}
              or{' '}
              <Link href={sectionUrl('5.1')} style={styles.inlineLink}>
                ambient
              </Link>
              , you can start there too.
            </Text>
            <Text style={styles.paragraph}>
              This started as one very long blog post, so I’ve split it into short entries. Pick one
              that catches your ear and spend some time with it.
            </Text>
            <Button href={articleUrl} style={styles.button}>
              Have a read and a listen
            </Button>
            <Section style={styles.feedback}>
              <Text style={styles.feedbackText}>
                What would you add?{' '}
                <Link href='https://www.instagram.com/goosebumps.fm/' style={styles.inlineLink}>
                  Send me a track on Instagram
                </Link>
                . I’d love to hear how you found the new format too. What worked? What got in the
                way?
              </Text>
            </Section>
            <Text style={styles.paragraph}>
              I’ll be sharing tracks there over the next week or so. Give the page a follow and
              repost anything you’re feeling.
            </Text>
            <Text style={styles.signature}>
              <Link href='https://goosebumps.fm/profile/guidefari' style={styles.inlineLink}>
                Guide
              </Link>
            </Text>
          </Section>
          <Section style={styles.footer}>
            <Text style={styles.footerText}>
              <Link href='https://goosebumps.fm' style={styles.footerLink}>
                goosebumps.fm
              </Link>
              {' · '}
              <Link href={unsubscribeUrl} style={styles.footerLink}>
                Unsubscribe
              </Link>
            </Text>
          </Section>
        </Container>
      </Body>
    </Html>
  )
}

OdeToJazzEmail.PreviewProps = {
  logoUrl: '/static/gbfm-wordmark.png',
  unsubscribeUrl: 'https://example.com/unsubscribe/preview-only',
} satisfies OdeToJazzEmailProps

export default OdeToJazzEmail
