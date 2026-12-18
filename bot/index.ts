// Sowcast Discord bot. A long-running Node process, separate from the Next.js app.
// Run with: npm run bot   (loads .env, see package.json)
//
// Needs DISCORD_TOKEN and DISCORD_CLIENT_ID. Optional: DISCORD_GUILD_ID to register the
// slash commands in one server (instant) instead of globally (can take up to an hour).
// Uses Supabase when SUPABASE_URL and SUPABASE_SERVICE_KEY are set, otherwise memory.

import { Client, Events, GatewayIntentBits, MessageFlags, REST, Routes } from "discord.js";
import { splitMessage } from "../lib/format";
import { createLocationResolverFromEnv } from "../lib/locations";
import { createStoreFromEnv } from "../lib/supabase-store";
import { runCommand, type OptionValue } from "./commands";
import { buildCommands } from "./definitions";

// Commands that show a farmer's own data are replied to privately.
const PRIVATE_COMMANDS = new Set([
  "register",
  "plant",
  "mycrops",
  "farms",
  "editfarm",
  "deletefarm",
  "editcrop",
  "deletecrop",
]);

async function main() {
  const token = process.env.DISCORD_TOKEN;
  const clientId = process.env.DISCORD_CLIENT_ID;
  if (!token || !clientId) {
    console.error("Missing DISCORD_TOKEN or DISCORD_CLIENT_ID. Add them to .env and try again.");
    process.exit(1);
  }

  const { store, kind } = createStoreFromEnv();
  console.log(`Using the ${kind} store.`);
  const locations = createLocationResolverFromEnv();

  // Register slash commands.
  const rest = new REST({ version: "10" }).setToken(token);
  const guildId = process.env.DISCORD_GUILD_ID;
  const route = guildId
    ? Routes.applicationGuildCommands(clientId, guildId)
    : Routes.applicationCommands(clientId);
  await rest.put(route, { body: buildCommands() });
  console.log(`Registered slash commands ${guildId ? `in guild ${guildId}` : "globally"}.`);

  const client = new Client({ intents: [GatewayIntentBits.Guilds] });

  client.once(Events.ClientReady, (c) => console.log(`Logged in as ${c.user.tag}.`));

  client.on(Events.InteractionCreate, async (interaction) => {
    if (!interaction.isChatInputCommand()) return;
    try {
      const priv = PRIVATE_COMMANDS.has(interaction.commandName);
      // Deferring first: the forecast fetch can take longer than Discord's 3 second limit.
      await interaction.deferReply(priv ? { flags: MessageFlags.Ephemeral } : undefined);

      const options: Record<string, OptionValue> = {};
      for (const o of interaction.options.data) {
        if (typeof o.value === "string" || typeof o.value === "number" || typeof o.value === "boolean") {
          options[o.name] = o.value;
        }
      }

      const text = await runCommand(
        { name: interaction.commandName, options },
        { userId: interaction.user.id, store, locations },
      );

      const [first, ...rest] = splitMessage(text);
      await interaction.editReply(first);
      for (const chunk of rest) {
        await interaction.followUp({ content: chunk, flags: priv ? MessageFlags.Ephemeral : undefined });
      }
    } catch (e) {
      console.error("Interaction failed:", e);
      if (interaction.deferred || interaction.replied) {
        await interaction.editReply("⚠️ Something went wrong on our side. Please try again.").catch(() => {});
      }
    }
  });

  await client.login(token);
}

main().catch((e) => {
  console.error("Bot failed to start:", e);
  process.exit(1);
});
