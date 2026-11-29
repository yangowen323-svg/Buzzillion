import { LegalPage, legalMetadata } from '@/components/legal-page';

export const metadata = legalMetadata('Attribution');

export default function AttributionPage() {
  return <LegalPage title="Attribution" summary="Credits for the game and the community references behind Buzzillion’s trivia.">
    <section aria-labelledby="game-credit">
      <h2 id="game-credit">Bee Swarm Simulator</h2>
      <p>Buzzillion is an unofficial fan project about Bee Swarm Simulator, created by Onett on Roblox. Buzzillion has no sponsorship, endorsement, or affiliation with Onett, Roblox, or the reference publishers.</p>
      <p><a href="https://www.roblox.com/games/1537690962/Bee-Swarm-Simulator">Bee Swarm Simulator on Roblox</a></p>
    </section>
    <section aria-labelledby="wiki-credit">
      <h2 id="wiki-credit">Bee Swarm Simulator Wiki contributors</h2>
      <p>We credit the Bee Swarm Simulator Wiki community for reference material used to verify game facts. Questions use original prompts and factual answers. Round reveals link to supporting articles, whose histories identify contributors.</p>
      <p>Fandom’s published policy generally applies Creative Commons Attribution-ShareAlike 3.0 Unported to community text, subject to page-specific exceptions and other rights. Reuse of material under that license requires appropriate credit and a license link. Adaptations must identify the changes and follow the applicable ShareAlike terms. Individual images, audio, and third-party material may have different terms.</p>
      <ul>
        <li><a href="https://bee-swarm-simulator.fandom.com/wiki/Bee_Swarm_Simulator_Wiki">Bee Swarm Simulator Wiki on Fandom</a></li>
        <li><a href="https://www.fandom.com/licensing">Fandom licensing policy</a></li>
        <li><a href="https://creativecommons.org/licenses/by-sa/3.0/">Creative Commons Attribution-ShareAlike 3.0 Unported</a></li>
      </ul>
    </section>
    <section aria-labelledby="other-references">
      <h2 id="other-references">Other community references</h2>
      <p>Additional game facts come from Bloxodes, BSSMeta, and the independent Bee Swarm Simulator references listed below. Links in round reveals identify the references for individual questions.</p>
      <ul>
        <li><a href="https://bloxodes.com/wiki/bee-swarm-simulator">Bloxodes Bee Swarm Simulator guide</a></li>
        <li><a href="https://bssmeta.org/about">BSSMeta</a></li>
        <li><a href="https://beeswarmsimulatorwiki.com/">Bee Swarm Simulator Wiki community site</a></li>
        <li><a href="https://beeswarmsimulator.org/bees?rarity=mythic">BSS Nexus bee encyclopedia</a></li>
      </ul>
    </section>
    <section aria-labelledby="assets-corrections">
      <h2 id="assets-corrections">Artwork and corrections</h2>
      <p>Buzzillion’s game interface and decorative artwork were made for this project. Site-wide notices describe general licensing practice. Source-specific permissions and exceptions remain part of the owner’s pre-launch review.</p>
      <p>The interface uses the Inter and Space Grotesk typefaces and Lucide icons, including Feather-derived icons. <a href="/asset-licenses.txt">Type and icon license notices</a></p>
      <p>For a credit, source, or rights concern, use the private contact provided with your beta invitation.</p>
    </section>
  </LegalPage>;
}
