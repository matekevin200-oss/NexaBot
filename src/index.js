    await require('./applications').syncApplicationPanels(readyClient).then(({ checked, failed }) => {
      console.log(`TGF-panelek megjelenésének szinkronja: ${checked} ellenőrizve, ${failed} hibás.`);
    }).catch((error) => recordError(error, { command: 'application_panel_sync' }));
    await require('./amsz-setup').run(readyClient).then((result) => {
      if (result?.completed) console.log(`AMSZ mentőszolgálati szerverbeállítása kész: ${JSON.stringify(result.report)}`);
      else if (result?.skipped) console.log(`AMSZ beállítás kihagyva: ${result.reason}`);
    }).catch((error) => recordError(error, { command: 'amsz_full_server_rebuild', guildId: require('./amsz-setup').GUILD_ID }));
    await restoreGiveaways(readyClient);