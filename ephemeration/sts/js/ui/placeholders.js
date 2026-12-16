/* Placeholder screens: Coming Soon (spec 3.2). */
(function () {
  'use strict';
  const { h } = STS.ui;
  const back = () => h('a', { class: 'btn btn-link', href: '#/menu' }, 'Back to menu');

  const COMING = {
    glossary: 'Glossary',
    test3d: '3D Testing Scene'
  };

  STS.registerScreen('coming', {
    className: 'stub',
    mount(el, [key]) {
      const name = COMING[key];
      if (!name) { STS.navigate('/menu'); return; }
      el.append(h('h1', null, name), h('p', { class: 'soon' }, 'Coming Soon'), back());
      return name;
    }
  });

})();
