// Slash command definitions sent to Discord. Option names must match bot/commands.ts.

import { SlashCommandBuilder } from "discord.js";
import { listCrops } from "../lib/crops";

export function buildCommands() {
  const cropChoices = listCrops().map((c) => ({ name: c.displayName, value: c.crop }));

  return [
    new SlashCommandBuilder()
      .setName("register")
      .setDescription("Add a farm, or move one you already have")
      .addStringOption((o) => o.setName("place").setDescription("A place in Nigeria, with its state if you can, e.g. Kano or Kuje, FCT"))
      .addNumberOption((o) => o.setName("lat").setDescription("Latitude, if your town is not in the list"))
      .addNumberOption((o) => o.setName("lon").setDescription("Longitude, if your town is not in the list"))
      .addStringOption((o) =>
        o
          .setName("name")
          .setDescription("A name for the farm. A new name adds a farm; an existing name moves it (default: the place)"),
      ),

    new SlashCommandBuilder()
      .setName("plant")
      .setDescription("Record a crop you planted")
      .addStringOption((o) =>
        o.setName("crop").setDescription("Which crop").setRequired(true).addChoices(...cropChoices),
      )
      .addStringOption((o) => o.setName("date").setDescription("Planting date as YYYY-MM-DD (default: today)"))
      .addBooleanOption((o) => o.setName("irrigated").setDescription("Do you water it (irrigation or fadama)?"))
      .addStringOption((o) => o.setName("farm").setDescription("Which of your farms (default: your default farm)")),

    new SlashCommandBuilder()
      .setName("forecast")
      .setDescription("7-day weather forecast")
      .addStringOption((o) => o.setName("place").setDescription("A place in Nigeria, with its state if you can (default: your farm)"))
      .addStringOption((o) => o.setName("farm").setDescription("Which of your farms (default: your default farm)")),

    new SlashCommandBuilder()
      .setName("mycrops")
      .setDescription("Stage advice and warnings for your crops")
      .addStringOption((o) => o.setName("farm").setDescription("Which of your farms (default: your default farm)")),

    new SlashCommandBuilder().setName("farms").setDescription("List your farms"),

    new SlashCommandBuilder()
      .setName("editfarm")
      .setDescription("Rename a farm or move it to a new place")
      .addStringOption((o) => o.setName("farm").setDescription("Which of your farms (default: your default farm)"))
      .addStringOption((o) => o.setName("new_name").setDescription("A new name for the farm"))
      .addStringOption((o) => o.setName("place").setDescription("Move the farm to this town. This makes it your default farm"))
      .addNumberOption((o) => o.setName("lat").setDescription("Move the farm: latitude"))
      .addNumberOption((o) => o.setName("lon").setDescription("Move the farm: longitude")),

    new SlashCommandBuilder()
      .setName("deletefarm")
      .setDescription("Delete a farm and all its crops (asks you to confirm first)")
      .addStringOption((o) => o.setName("farm").setDescription("The farm to delete").setRequired(true))
      .addBooleanOption((o) => o.setName("confirm").setDescription("Set to True to really delete. Leave out to preview")),

    new SlashCommandBuilder()
      .setName("editcrop")
      .setDescription("Change a crop you recorded, or move it to another farm")
      .addStringOption((o) =>
        o.setName("crop").setDescription("Which crop to change").setRequired(true).addChoices(...cropChoices),
      )
      .addStringOption((o) => o.setName("farm").setDescription("The farm it is on (default: your default farm)"))
      .addStringOption((o) => o.setName("planted_on").setDescription("Its current planting date, if you have several of this crop (YYYY-MM-DD)"))
      .addStringOption((o) =>
        o.setName("new_crop").setDescription("Change it to this crop").addChoices(...cropChoices),
      )
      .addStringOption((o) => o.setName("new_date").setDescription("The correct planting date (YYYY-MM-DD)"))
      .addBooleanOption((o) => o.setName("irrigated").setDescription("Do you water it?"))
      .addStringOption((o) => o.setName("move_to").setDescription("Move it to this other farm of yours")),

    new SlashCommandBuilder()
      .setName("deletecrop")
      .setDescription("Delete a crop record (asks you to confirm first)")
      .addStringOption((o) =>
        o.setName("crop").setDescription("Which crop to delete").setRequired(true).addChoices(...cropChoices),
      )
      .addStringOption((o) => o.setName("farm").setDescription("The farm it is on (default: your default farm)"))
      .addStringOption((o) => o.setName("planted_on").setDescription("Its planting date, if you have several of this crop (YYYY-MM-DD)"))
      .addBooleanOption((o) => o.setName("confirm").setDescription("Set to True to really delete. Leave out to preview")),
  ].map((c) => c.toJSON());
}
