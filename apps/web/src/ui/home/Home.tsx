import { Hero } from './Hero';
import { HowItWorks } from './HowItWorks';
import { PrivacyStrip } from './PrivacyStrip';
import { SampleGallery } from './SampleGallery';

export function Home() {
  return (
    <div class="home">
      <Hero />
      <PrivacyStrip />
      <SampleGallery />
      <HowItWorks />
    </div>
  );
}
