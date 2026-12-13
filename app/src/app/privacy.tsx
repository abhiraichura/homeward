import { View } from 'react-native';
import { Card, Header, Screen, Text } from '@/components/ui';
import { currentServerUrl } from '@/lib/api';
import { useConfig } from '@/lib/hooks';

const SECTIONS: Array<{ title: string; body: string[] }> = [
  {
    title: 'What Homeward is for',
    body: ['Homeward lets the people you choose follow a trip you are on: where you are, when you will arrive, and short updates along the way. It is not a way to watch someone who does not know.'],
  },
  {
    title: 'What is collected',
    body: [
      'Your account: name, email address, a password (stored only as a salted hash) and, if you add one, a phone number.',
      'Sign-in protection: a short log of sign-ins and security changes (when, the network address and a description of the device) so you can spot anything unfamiliar, and, if you turn on two-step verification, its secret, stored encrypted.',
      'Trips you plan: places, times, flight or train numbers and any notes you add.',
      'Your location: only while you have started a trip and sharing is on. Not before, not after, and not when sharing is paused.',
      'Your circles, who follows each trip, and the alert settings you choose.',
      'People you ask to follow a trip by text, WhatsApp or email: the name you give them and the number or address you type, kept so the updates can be sent.',
      'A push token for each device you turn alerts on for.',
    ],
  },
  {
    title: 'Who can see it',
    body: [
      'Only the people you add to a trip, either in the app or through a private link. They see the live position, the arrival time and the updates you allow. Link viewers see nothing else.',
      'You can pause sharing, end a trip, or stop a link at any time. A stopped link shows nothing.',
      'Nobody is sent updates by text, WhatsApp or email until they have said yes. They are asked once, with no location in the message. They can stop at any time, or ask never to be contacted by Homeward at all. For that, a scrambled fingerprint of their number or address is kept so they are not asked again, not the number or address itself.',
      'The person who runs the Homeward server can technically read what is stored on it. If you use a server run by someone else, they are responsible for it.',
    ],
  },
  {
    title: 'Other services used',
    body: [
      'Map pictures come from a tile server (OpenStreetMap by default). Your device asks for them directly, so that server sees your IP address.',
      'Place search uses Nominatim, routes use OSRM, nearby places use OpenStreetMap data through Overpass, and local history uses Wikipedia. The Homeward server makes these requests, sending the words you typed or a map position, not your name.',
      'Flight details use a flight data provider when the server has one set up, and only the flight number and date are sent.',
      'Alerts go through Expo’s push service (phones), your browser’s push service (web), and email, SMS or WhatsApp providers if the server has them set up.',
    ],
  },
  {
    title: 'How long it is kept',
    body: [
      'The detailed location trail of a finished trip is deleted after a set number of days (30 by default). The trip summary and its updates stay until you delete them.',
      'Deleting your account removes your profile, circles you own, trips and location history straight away.',
      'You can download everything stored about you at any time from Settings.',
      'Server backups are copies of the stored data, kept for a short time by the person who runs the server. A deleted account disappears from backups as they are replaced.',
    ],
  },
  {
    title: 'Age',
    body: ['Homeward is for people aged 16 and over. Accounts for younger children are not supported.'],
  },
  {
    title: 'SOS',
    body: ['When you press SOS, your last known position and an optional message go to everyone following that trip, right away. Homeward does not contact emergency services. If you are in danger, call them first.'],
  },
];

export default function Privacy() {
  const config = useConfig();
  return (
    <Screen gap={16}>
      <Header title="Privacy" subtitle="In plain words" back large />
      <Text tone="muted">This is how the software behaves by default. {config.data ? `This server (${currentServerUrl().replace(/^https?:\/\//, '')}) is running ${config.data.name} ${config.data.version}.` : ''}</Text>
      {SECTIONS.map((s) => (
        <Card key={s.title} style={{ gap: 8 }}>
          <Text variant="h3" accessibilityRole="header">
            {s.title}
          </Text>
          <View style={{ gap: 8 }}>
            {s.body.map((b) => (
              <Text key={b} tone="muted">
                {b}
              </Text>
            ))}
          </View>
        </Card>
      ))}
    </Screen>
  );
}
