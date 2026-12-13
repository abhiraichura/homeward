// Safety information, written once and shown both on the public page (for people who never use the app, such as someone who
// got a text they did not expect) and inside the app. Plain words, no jargon, and nothing here promises more than the software does.

export interface HelpSection {
  title: string;
  body: string[];
}

export const SAFETY_SECTIONS: HelpSection[] = [
  {
    title: 'You got a message and you do not know why',
    body: [
      'Someone typed your phone number or email address into their trip. That is all that has happened. Until you say yes, nothing else is sent to you and nobody can see anything about you.',
      'Choose “No thanks” and it ends there. Choose “Never let anyone send me trip updates” and Homeward will refuse to message that number or address for anyone, from now on. You do not need an account for either.',
      'To make that last promise, Homeward keeps a scrambled fingerprint of your number or address, not the number or address itself.',
    ],
  },
  {
    title: 'Who can see where you are',
    body: [
      'Homeward is built so that a person’s location is only shared from their own phone, only after they start a trip, and only with the people they pick. It cannot show where someone is unless their phone is running the app with a trip started.',
      'On Android, a notice that reads “Homeward is sharing your trip” stays on the screen for as long as the phone is sharing its location. On an iPhone, a blue indicator shows at the top of the screen while it shares in the background.',
      'Everyone who follows a trip can be seen by the person travelling, and they can remove any follower, pause sharing or end the trip at any moment.',
      'Homeward is made for sharing a trip with people who know about it. Using it to watch someone who does not know, or has not agreed, is misuse.',
    ],
  },
  {
    title: 'If you think someone is following you through Homeward',
    body: [
      'Look at your phone’s list of apps for Homeward, and at the notification above. If you did not put it there, remove it.',
      'If Homeward is yours, open Settings and check recent activity. If anything looks unfamiliar, change your password, turn on two-step verification and choose “Sign out everywhere”.',
      'Think about your safety before you act. If someone controls your phone or your accounts, removing an app they put there may alert them. If that worries you, ask for help first, from a trusted person or a support service in your country, and use a different device if you can.',
      'The Coalition Against Stalkerware (stopstalkerware.org) explains how to check a phone and where to find help.',
    ],
  },
  {
    title: 'If you are in danger',
    body: [
      'Call your local emergency number first. Homeward’s SOS button tells the people following your trip, but it does not call the emergency services for you.',
      'If you are in a country you do not know the number for, 112 works on many mobile phones around the world, though not everywhere.',
    ],
  },
  {
    title: 'Reporting misuse',
    body: [
      'You do not need an account to report. Use “Report misuse” on this page, or on the page you were sent. It goes to the person who runs this Homeward service, who can switch an account off.',
      'Say what happened and, if you want a reply, how to reach you. Do not put anything in it that you would not want the person you are reporting to find out.',
    ],
  },
];
