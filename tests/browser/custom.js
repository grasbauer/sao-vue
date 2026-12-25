/* global window */
window.Sao = window.Sao || {};
window.Sao.Plugins = window.Sao.Plugins || [];
window.Sao.Plugins.push({
  get_plugins: function(model) {
    if (model !== 'fixture.record') return [];
    return [[
      'Sample custom plugin',
      function(data) {
        window.customPluginData = data;
        window.Sao.Tab.create({ model: 'custom.plugin', name: 'Custom plugin' });
      },
    ]];
  },
});
window.customScriptLoaded = true;
