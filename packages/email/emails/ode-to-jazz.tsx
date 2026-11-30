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

export const odeToJazzSubject = 'An ode to jazz. Come try something with me?'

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
      <Preview>A pause to appreciate the music, and an experiment in how to share it.</Preview>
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
              Jazz has quietly become such a big part of my music life. I&apos;ve spent years
              listening to these records without really stopping to appreciate how much they mean to
              me. So I took some time to do that.
            </Text>
            <Text style={styles.paragraph}>
              <Link href={articleUrl} style={styles.inlineLink}>
                An ode to jazz
              </Link>{' '}
              brings some of them together:{' '}
              <Link href={sectionUrl('1.1')} style={styles.inlineLink}>
                Tuku
              </Link>{' '}
              and{' '}
              <Link href={sectionUrl('1.2')} style={styles.inlineLink}>
                Mapfumo
              </Link>
              , the drums that had me losing my mind watching{' '}
              <Link href={sectionUrl('2.3')} style={styles.inlineLink}>
                Yussef Dayes
              </Link>
              ,{' '}
              <Link href={sectionUrl('2.5')} style={styles.inlineLink}>
                music I share with my sister and Takunda
              </Link>
              , and the places where jazz meets my love for{' '}
              <Link href={sectionUrl('4.1')} style={styles.inlineLink}>
                hip-hop
              </Link>{' '}
              and{' '}
              <Link href={sectionUrl('5.1')} style={styles.inlineLink}>
                ambient
              </Link>
              .
            </Text>
            <Text style={styles.paragraph}>
              There&apos;s also a little experiment here. This started as a normal blog post, but it
              got long and overwhelming. I&apos;m trying a different way of presenting it, breaking
              the music and notes into smaller pieces that are easier to spend time with.
            </Text>
            <Text style={styles.paragraph}>
              It&apos;s still a work in progress, and I&apos;d love some eyes and ears on it while
              it&apos;s early enough for your feedback to shape it.
            </Text>
            <Button href={articleUrl} style={styles.button}>
              Have a read and a listen
            </Button>
            <Section style={styles.feedback}>
              <Text style={styles.feedbackText}>
                What&apos;s sticking? What sucks? What&apos;s meh? Does the presentation make it
                easier to find your way through, or does it get in the way?
              </Text>
            </Section>
            <Text style={styles.paragraph}>
              You don&apos;t need to get through everything. Pick something that catches your ear,
              spend a little time with it, and tell me how you found it.
            </Text>
            <Text style={styles.paragraph}>
              I&apos;ll also be sharing these tracks over on{' '}
              <Link href='https://www.instagram.com/goosebumps.fm/' style={styles.inlineLink}>
                Instagram
              </Link>{' '}
              over the next week or so. If you haven&apos;t already, give the page a follow. Repost
              anything you&apos;re feeling too. Let&apos;s get more people tuned into the FM.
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
