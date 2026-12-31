# Three Studio

Un éditeur de jeux vidéo 3D pour ordinateur, basé sur Three.js (WebGPU), React et Electron.
Voir `README.md` pour savoir comment le lancer.

## Les notes de travail ne sont pas dans le dépôt

`docs/` est **ignoré par git**. Les notes, les plans et les documents de décision y vivent en local et
n'y sont jamais commités. Si le dossier est là sur cette machine, il est à lire ; s'il ne l'est pas
après un clone, c'est normal, et rien dans le code n'en dépend.

Conséquence à connaître : **n'ajoutez pas de citation vers un document de `docs/`** dans un commentaire.
Elle ne résoudrait pour personne d'autre. Le raisonnement va dans le commentaire lui-même — c'est de
toute façon là qu'il est le plus utile, juste à côté du code qu'il explique.

## Conventions déjà imposées par ce dépôt

- **Les commentaires expliquent *pourquoi*, avec autant de détails que nécessaire lorsque le pourquoi
  a déjà fait perdre une matinée à quelqu'un.** Faites de même. Un commentaire qui se contente de
  reformuler le code est du bruit ; un commentaire qui explique le problème ou l'échec ayant motivé
  le code est utile.
- **Jusqu'à la 1.0.0, un format persisté change en changeant de version.** Tout changement de format
  incrémente son numéro de version. `PROJECT_FORMAT_VERSION` bouge avec tout changement de format d'un
  fichier du projet, et un projet d'une autre version est refusé à l'ouverture, avant qu'une scène soit
  lue. Un fichier refusé l'est avec ses diagnostics — le fichier, l'endroit, la raison — montrés à
  l'ouverture ; aucun décodeur ne remplit ni ne convertit ce qu'il lit, et seule la hiérarchie d'une
  scène est soignée à la lecture. Un fichier d'une autre version est refusé avec un diagnostic s'il fait
  partie du projet (`project.json`, scènes, prefabs, assets et leurs sidecars). S'il fait partie des
  données de l'application (dispositions des panneaux, réglages de Three Studio — raccourcis compris —, projets
  récents, jeton et dossiers de captures des appareils, dossiers de sortie des builds), il n'est pas lu : l'éditeur
  repart des valeurs par défaut et le dit une fois. Seul ce qu'un téléphone retient — le jeton des appareils, leur
  certificat — est gardé tant qu'il sert, quelle que soit la version de son fichier. Un réglage se stocke en surcharge
  par id pointé (`project.json`, `settings.json`) : en ajouter un ne change aucun format, un id inconnu reste tel qu'il
  a été trouvé, une valeur de projet qui ne se décode pas refuse le projet, une valeur d'application n'est pas lue et
  c'est dit une fois. Le défaut d'un réglage de projet fait partie du format : le changer incrémente
  `PROJECT_FORMAT_VERSION`, et à partir de la 1.0.0 il ne change plus ; celui d'un réglage d'application peut changer.
  Un réglage qui change de sens prend un nouvel id. Pas de code de migration : n'en ajoutez pas, et celui qui reste est appelé à
  disparaître. Les données d'un type inconnu, comme le composant d'un module absent, restent exactement
  telles qu'elles ont été trouvées. **À partir de la 1.0.0, la règle additive revient :** ajoutez des
  champs, n'en supprimez jamais, et remplissez les champs manquants à partir de la factory propre au
  type, jamais à partir d'une seconde liste.
- **Un type de composant se décrit par son schéma.** `defineComponent` en dérive le type TypeScript
  (`Infer`), la factory, le décodeur, les références et la pane de l'Inspector ; on n'écrit à la main ni
  interface, ni `fill`, ni liste de références, ni pane. Ce que le schéma ne peut pas dire passe par
  l'extension de pane du type (`drawers`, `after`). Ce qu'un type exige ou refuse à côté de lui
  (`requires`, `excludes`, `multiple`), ce qu'il devient quand le dessin de son entité passe à d'autres
  (`followsDrawing`), les champs qui se règlent pendant Play (`tunable`), l'objet qu'un asset remplit
  (`linkedBy`) et l'asset posé dans la vue avec lequel il vient (`comesWith` : le Collider d'un modèle) se
  déclarent sur le type, jamais dans une table du noyau : l'Inspector, les commandes de scène et le réglage en Play ne nomment aucun type de composant, ce que `test/architecture.test.ts`
  vérifie. `onePerScene` y marque ce dont une scène ne dessine qu'un, comme un ciel : sans sélection, l'Inspector montre
  l'entité qui le porte, ou propose de l'ajouter. Chaque type porte sa `version`, et chaque fichier de scène ou de prefab enregistre dans
  `componentVersions` celle de chaque type dont il tient un composant : un type connu à une autre version
  fait refuser le fichier, un type inconnu garde la sienne telle qu'elle a été trouvée. Changer les
  champs d'un type du noyau incrémente sa version et `PROJECT_FORMAT_VERSION` ; un module n'incrémente
  que la version de son type.
- **Une instance n'enregistre que ce qui lui est propre.** Ce qu'elle change de son prefab se garde champ par champ, à son
  chemin (`material.color`, `props.target`) : un objet se traverse, une union ou une liste est une seule valeur, et un champ
  `custom` dont chaque nom est une valeur le dit (`byName`). Elle suit son prefab pour le reste. Le fichier d'un prefab ne
  nomme aucune entité de la scène où il a été fait : *Create Prefab* et *Apply Overrides* laissent sur l'instance ce qui en
  nomme une, et le disent.
- **Un réglage s'enregistre.** Une définition (`defineSetting`) : un id pointé préfixé par son propriétaire, une
  portée (projet ou application), un champ du schéma et son défaut, une catégorie et une section ; l'`activate` de la
  partie core l'enregistre, et il se lit par sa poignée, jamais par le texte de son id. Project Settings et Three
  Studio Settings sont une vue dérivée des champs ; le tiroir d'un réglage et la page d'une catégorie viennent de la
  partie éditeur. Un réglage qui nomme ce que le projet peut ne plus avoir, une scène par exemple, le dit (`missing`) :
  `check` le demande à chacun et n'en connaît aucun. Un module ajoute un réglage, une catégorie et un tiroir sans toucher
  au noyau, ce que `test/probe.test.ts` vérifie.
- **Un type d'asset s'enregistre.** Une définition (`defineAssetKind`) dans la partie core de son propriétaire : son id
  — une ligne d'`AssetKinds`, écrite là où il est défini —, sa version, son libellé, le schéma de ses réglages et, pour
  un type de bibliothèque, le format de ses documents (`LibraryFormat`) ; l'`activate` de la partie core l'enregistre
  avant ses importeurs. Le sidecar d'un asset enregistre la version de son type ; ses réglages traversent le pont en
  JSON et se décodent par le schéma de leur type là où sont les registres — le main, la fenêtre, le player. Un sidecar
  qui ne se décode pas est nommé, à l'ouverture ou quand il arrive, et laissé tel qu'il a été trouvé ; le fichier d'un type inconnu et son
  sidecar restent tels qu'ils ont été trouvés. Les documents d'une bibliothèque passent par des canaux génériques et le
  service des assets les tient par type. Un monde les reçoit tous, par type (`Libraries`), et chacun lit les siens par la
  poignée du type (`documentsOf(world.libraries, kind)`) ; ce qu'un document nomme, son format le dit (`assets`,
  `components`), et un seul parcours le suit (`collectSceneAssets`) pour ce qu'une scène tient comme pour ce qu'un build
  embarque. Ce que le projet ne sait que de son fichier est dans sa partie backend
  (`BackendRegistries.assetKindBackends`), s'il en a besoin : ce que ses octets disent de ses réglages (`settle`, demandé
  à l'adoption, à l'import et quand le fichier change hors de l'éditeur — l'encodage d'une image), la copie par laquelle
  il se charge (`copy`), le fichier unique où partent ses assets (`bundle` : les scripts compilés). Elle reçoit des
  fichiers et des réglages, jamais le projet ni l'hôte du backend, et n'écrit rien d'autre que ce que lit son
  compilateur ; aucun autre fichier de `packages/project` ne nomme un type d'asset, ce que `test/architecture.test.ts`
  vérifie. Un asset part une seule fois dans un build : avec son fichier et ses compagnons, en document dans
  `build.json`, ou dans le fichier unique de son type. Ce que ce fichier unique devient dans une page est dit par son
  chargeur (`RuntimeRegistries.bundleLoaders`), le monde le reçoit par type (`world.bundles`), et seul son module sait
  le lire ; celui qui ne peut pas se faire lève `BundleRefused` : son titre et ses fautes, que le build, un device et
  `check` disent tels quels. `build.json` range documents et fichiers uniques par type ; le player le lit par `decodeBuildManifest`, puis avec
  ses registres, et un refus arrête le jeu en nommant sa place. Appliquer de nouveaux réglages réécrit le sidecar et la
  copie réduite ; eux, ou un fichier changé hors de l'éditeur, font oublier l'asset au cache de chaque fenêtre, et chaque
  monde remonte ce qui le nomme. La partie éditeur d'un type donne sa vue (`assetKindViews` : icône, vignette, aperçu,
  ouverture, dépôt) ; le panneau Project, le dialogue d'import et l'Inspector d'un asset en dérivent. Un module ajoute un
  type sans toucher au noyau, ce que `test/probe.test.ts` vérifie.
- **Un asset chargé appartient au cache du projet.** Un modèle ou une image se tient (`holdModel`,
  `holdTexture`, `preload`) et se rend ; celui qui le tient ne le libère jamais : le cache le libère
  après la dernière prise, au-delà de son budget, à la frame suivante. Ce qu'un monde en cours de jeu
  peut changer d'un asset — les matériaux d'un modèle — est sa copie ; géométrie et images sont
  partagées, en lecture seule. Une image n'a qu'une copie sur la carte graphique par façon d'en lire les pixels,
  quels que soient les matériaux et les mondes qui la portent : le correctif de three la partage, chaque porteur
  gardant sa répétition et son décalage. Écrire dans une image tenue l'écrit donc pour tous, et `needsUpdate` posé
  sur la texture d'un porteur la fait renvoyer.
  Un type d'asset dit comment ses fichiers se chargent par un lecteur (`defineAssetLoader`, dans
  `RuntimeRegistries.assetLoaders`) : comment un fichier devient une valeur, ce qu'elle pèse, comment on la libère. Une
  valeur se tient avec lui, typée (`cache.hold(lecteur, id)`) — `holdModel` et `holdTexture` passent par là —, et `landed`
  la donne aussitôt si elle est déjà là. Ce qui ne lit qu'un format rare est un `import()` du lecteur. Un type de
  bibliothèque n'en a pas : ses assets partent en documents, et un build n'a pas leur fichier.
- **Une scène tourne dans un monde.** La vue d'édition est un `World` qui ne simule rien ; Play, un device et
  le player font tourner un `World` en jeu. Ses phases sont fixes (`update`, `fixed`, `lateUpdate`)
  et le noyau tient le pas fixe ; ce qui simule est un sous-système enregistré
  (`RuntimeRegistries.subsystems`), avec ses diagnostics et son accesseur (`physicsOf(world)`), jamais un
  champ du monde ni un contexte fourre-tout. Il déclare son rang (`order`), dans lequel les sous-systèmes se
  construisent, montent et démarrent — un module s'enregistre après le noyau, l'ordre d'enregistrement ne dit
  donc rien —, et sa place dans chaque phase où elle compte (`phases` ; à égalité, le rang décide).
  Ce qu'un sous-système doit démarrer avant son premier composant se dit par `prepare` : la scène qui en tient un
  l'attend en se chargeant, et un composant que rien n'annonçait retient les frames du monde jusque-là.
  Un monde se dessine par `RenderHost.drawWorld`, qui le parcourt une seule fois par frame : l'objet d'une entité
  (`EntityObject`) garde la pose de son dernier parcours et passe ce qui n'a pas bougé.
  `runtime/src/world/` et ce qui dessine un document — le binder, le reconciler, l'arène, le cache d'assets — ne nomment
  aucun type de composant ni d'asset, ce que `test/architecture.test.ts` vérifie, et ce que
  le code du runtime alloue par frame tient dans un budget, ce que `worldAllocations.test.ts` vérifie.
- **Un monde en jeu tient son propre document.** `spawn`, `instantiate`, `destroy`, `putComponent`,
  `deleteComponent` et `setAssetValues` le changent et marquent ce qu'ils touchent ; une seule passe par
  frame, après `lateUpdate`, monte, rapièce et démonte le dessin et chaque sous-système, selon les types
  qu'il déclare (`mounts`). L'état chaud — poses, vitesses — n'y passe jamais, et un réglage en Play est
  une écriture de ce document, ou, pour un asset, des bibliothèques du monde, à lui seul : ce qui dessine
  par elles l'apprend aussitôt, et un sous-système les relit chaque fois qu'il en a besoin
  (`world.libraries`). Les behaviours d'une scène naissent quand elle est construite tout entière,
  tous les `onAwake` puis tous les `onStart` ; ceux d'un spawn à la fin de sa passe, avant leur premier
  `onUpdate`.
- **Un script passe par la façade.** Il tient une entité par un handle (`this.entity`, `this.world.entity(id)`, un par
  entité et par monde), la déplace par `this.transform` — les vecteurs du dessin, jamais le document —, lit un composant
  en lecture seule et en écrit un entier, décodé (`setComponent`) ; il crée et détruit par `this.world` et l'entité, et
  parle à une autre par `send`, entendu à la frame suivante. Ce que rend `instantiate` ne fait que placer le prefab :
  `find(type)` y donne l'entité qui porte un composant de ce type. L'`Object3D` reste accessible (`object3D`), hors
  contrat : la géométrie et les textures d'un modèle y sont partagées et en lecture seule. Ce qu'un module donne aux scripts
  (`this.body`, `this.audio`) est une contribution (`RuntimeRegistries.scriptMembers`), avec ses noms réservés et ses
  lignes de typings, et une entité qu'il y nomme — ce qu'un contact ou un rayon a touché — est son handle (`handleOf`),
  jamais son id ; `runtime/src/scripting/` ne nomme aucune fonctionnalité qui contribue, ce que
  `test/architecture.test.ts` vérifie, et les typings d'un projet sont générés depuis les registres. Ce qu'un script voit change avec
  `SCRIPT_API_VERSION`. La façade est au noyau ; le module `scripting` y fait tourner les fichiers d'un projet, et un
  autre module peut y faire tourner ses propres classes. `wait(seconds, callback)` et `repeat` comptent les secondes du
  jeu. Un bundle de scripts est un script classique, jamais un module importé : une page ne libère jamais un module, et
  chaque édition en gardait 3 Mo.
- **Un jeu tient un seul monde, où ses scènes se chargent.** Play, un device et le player font tourner un `Game` : un
  `World` pour toute la partie, où une scène se construit à part, cachée et montée par aucun sous-système, puis démarre
  d'un coup quand on l'active — prête n'est pas montrée. Une scène est active, et `go` la remplace ; les scènes additives
  restent jusqu'à `unload`, et ce qui doit survivre à un changement de scène vit dans l'une d'elles ou dans
  `this.scenes.data`. Les scènes persistantes du projet (`scenes.persistent`) se chargent en additif, dans l'ordre, et
  démarrent avant l'entrée — dans le Play, sur un device et dans un build, qui les embarque. Une scène tient chaque asset qu'elle nomme, prefabs instanciables compris, de sa lecture à son
  déchargement. Deux scènes d'un monde n'ont jamais un id d'entité en commun : un chargement en conflit est refusé avec
  un diagnostic, et un switch l'est avant de quitter la scène active. Une scène construite derrière une autre est compilée
  sous ce qu'elle dessinera, ses ombres comprises : ce qu'elle dessine est donc là avant qu'elle démarre, accroché à sa racine.
  Son hôte le tient suspendu (`setSuspended`) quand Play est en pause ou que personne ne regarde la page, et chaque
  sous-système l'apprend : ce qui continue entre deux frames, un son, s'arrête avec elles.
- **Ce qui dessine à côté des systèmes s'enregistre.** Un dessin (`defineDrawing`, `RuntimeRegistries.drawings`) est fait
  avec chaque monde, la vue d'édition comprise : il entend un document synchronisé, une visibilité qui change, une
  bibliothèque, un asset rechargé, la préparation d'une frame, et dit quel objet un rayon a touché. Systèmes et dessins
  reçoivent le même contexte (`SystemContext`), fait une fois par monde ; ce qui est à une fonctionnalité s'y lit par son
  accesseur (`materialsOf(ctx)`, `batchesOf(ctx)`, `sunOf(ctx)`), et une fonctionnalité de plus n'y ajoute aucun champ. Le
  fond, la lumière d'environnement et le brouillard se prennent (`ctx.slots.fog.claim`), comme la vue d'une caméra
  (`ctx.cameras.claim`) : une prise est dessinée. Pour les trois premiers, c'est celle de la scène active d'abord, puis de la
  première entité dans la Hiérarchie, jamais d'une entité cachée ; deux dans une scène sont dites une fois, et `follow` dit à
  une prise qu'elle est dessinée : ce qui coûte, un ciel, son image, sa lumière, ne se fait qu'alors. Ce par quoi une scène
  commence vient des parties core (`CoreRegistries.starters`), et un starter dit s'il va dans chaque nouvelle scène ou dans la
  première d'un projet. Un module dessine sans toucher au noyau, ce que `test/probe.test.ts` vérifie.
- **Une frame se dessine en couches.** Chaque vue — la vue d'édition, le jeu, l'aperçu d'import, le player, le launcher —
  dessine par son `RenderHost` : la passe 3D d'une scène par une caméra, par la pile de post-traitement quand elle porte un
  effet et sinon par `renderer.render` comme avant ; puis la scène posée par-dessus ; puis les couches d'écran du monde montré
  (`world.screen`), empilées au-dessus du canvas dans leur ordre. Une couche ne prend que les pointeurs qui tombent sur ce
  qu'elle rend interactif, et le jeu entend le reste sur son canvas : ce qui s'affiche par-dessus le jeu est une couche,
  jamais un morceau d'`Input`, qui n'expose que des axes et des touches virtuels. Les internes de three que le code touche
  passent par un seul adaptateur (`render/threeRenderer.ts`).
- **Aucune assertion de type ni état de module au-delà du ratchet.** `test/ratchet.test.ts` compte,
  fichier par fichier, les `as` (sauf `as const`) et les `<T>x`, les `!`, les `any`, les `@ts-ignore`,
  `@ts-expect-error` et `@ts-nocheck`, et l'état mutable au niveau d'un module : un `let` ou un `var`,
  un `new` (sauf une `WeakMap` ou un `WeakSet`, une table déclarée `ReadonlyMap` ou `ReadonlySet` et un
  objet-valeur comme un `Vector3`), une collection créée vide (sauf un tableau déclaré `readonly`), un
  store. Les comptes de `test/ratchetRecord.ts` ne font que baisser, et un nouveau fichier part de
  zéro. Une donnée venue de l'extérieur se décode, elle ne s'affirme pas — même quand une bibliothèque
  la rend en `any` : typer la variable n'est pas la décoder. Là où `!` supposait une valeur présente,
  `assertDefined` (`@three-studio/core`) la vérifie. Une exception permanente va dans la liste blanche
  du test, avec sa raison, et seulement dans le noyau.
- **Une référence est un identifiant** — jamais un nom, jamais un chemin. Les ids d'entité, de
  composant, d'asset et de scène ont leur propre type (`EntityId`, `ComponentId`, `AssetId`, `SceneId`)
  et ne naissent que dans `packages/core/src/ids.ts` : une fabrique (`createEntityId()`…), une
  vérification là où la valeur entre (`isEntityId(valeur)`…), ou `fixedId('entity', 'cube')` pour une
  constante écrite en dur. En mémoire, une collection dont on relit les clés comme des ids est une `Map`.
  Un record indexé par des ids ne vit que dans une forme JSON (un fichier, un message, les données d'un
  composant) : on y cherche par id, et ses clés ne redeviennent des ids qu'à travers `idMapOf`. Le test
  du ratchet refuse une vérification d'id écrite ailleurs que dans `ids.ts`. Un champ de schéma qui tient un asset ou une
  entité finit par `Id` (une liste, par `Ids`), ce que `test/architecture.test.ts` vérifie.
- **Rien ne s'enregistre à l'import.** Un type de composant, un système, un behaviour ou un importer est
  une définition exportée. Il n'entre dans un registre — un `Registry` de `@three-studio/core`, qui refuse
  un id déjà pris — que par l'`activate…` de sa couche, et seule la racine de composition de chaque app
  appelle les `activate…` : la fenêtre de l'éditeur (`apps/desktop/src/renderer/src/main.tsx`), le player
  (`apps/player/src/main.ts`), le main Electron (`apps/desktop/src/main/index.ts`), la ligne de commande
  (`apps/cli/src/main.ts`) ; les tests et `tools/` construisent les leurs. Une fonction qui lit un registre le
  reçoit en paramètre, jamais d'un module. Les classes d'un bundle de scripts appartiennent à ce bundle et passent
  au moteur en paramètre.
  Une racine n'accepte aucune mise à jour à chaud : en dev, une édition sous ce qu'elle active recharge la
  fenêtre. `test/architecture.test.ts` vérifie les racines.
- **Un module est un dossier, et le noyau ne le nomme pas.** `modules/<id>/` contient un `package.json`
  (`@three-studio/<id>`, son manifeste : ses modules et ses paquets tiers y sont déclarés) et une partie
  par couche où il a quelque chose, `src/core`, `src/runtime`, `src/editor`, `src/backend` — ce qu'il fait
  côté projet, dans le main —, chacune avec un `index.ts` qui exporte son `activate` et s'importe par
  `@three-studio/<id>/<partie>` ; `src/host-api` définit ce que sa fenêtre et son backend se disent, et
  n'active rien. `src/player` est un script que la page du player exécute à part : le module le bâtit dans son `dist/`,
  aucune racine ne l'active, aucun build ne l'emporte. Une partie n'atteint le noyau
  que par les points d'entrée de ses paquets (`@three-studio/core`, jamais un chemin profond), à sa couche
  ou en dessous ; ses propres parties plus basses et celles d'un module déclaré par leur chemin de paquet ;
  un import relatif ne sort pas de sa partie. Un type de composant s'ajoute au document depuis le module
  (`declare module '@three-studio/core' { interface ComponentTypes { … } }`) et se décrit par un schéma
  (`defineComponent`), d'où viennent son type, sa fabrique, son décodeur, ses références et sa pane. Aucun
  fichier hors du module ne l'importe ni n'écrit comme valeur — une chaîne, une clé d'objet — son id ou celui d'un de
  ses types, sauf les racines de composition, qui activent chaque partie de leurs couches après celle du noyau, les
  modules partout dans le même ordre : une dépendance avant qui en dépend, puis par id. Une racine passe un module qui ne lui
  apporte rien : le player veut une partie runtime, un type de composant ou un type d'asset ; la ligne de commande, un type
  de composant, un type d'asset, sa partie backend ou un réglage de projet. `packages/core` se déclare sans effet à
  l'import (`sideEffects: false`) : un script bâti n'en prend que ce qu'il utilise. Le harnais de mesure
  (`tools/perf/`), qui génère des scènes de ce que l'app livre, écrit aussi l'id d'un type, sans importer aucun module.
  Ajouter ou retirer un module, c'est son dossier et ces lignes-là : `npm run typecheck` compile aussi le noyau seul
  (`tsconfig.kernel.json`), et un composant dont le module manque reste dans la scène tel qu'il a été
  trouvé. Le noyau n'a plus qu'un type de composant, `prefabInstance`, et deux types d'assets, les images et les
  prefabs : maillages, modèles, matériaux, lumières et caméras sont à `render3d`, le ciel, la lumière d'environnement et le
  brouillard à `environment`. Seul, il ouvre et réécrit à l'octet
  près un projet fait avec tous les modules, ce que `test/kernelAlone.test.ts` vérifie.
  `test/architecture.test.ts` vérifie ces règles, et aucune assertion de type n'est admise dans un
  module.
- **Un module est un paquet.** Son `package.json` déclare tout ce que ses parties importent et rien d'autre, paquets
  du noyau compris, avec une entrée par partie ; ce que l'app apporte et que toutes ses parties ne demandent pas est une
  `peerDependency` optionnelle. `npm run build:packages` construit chaque paquet depuis son manifeste.
  `npm run check:packages` les installe dans un projet hors du dépôt, où ni les alias ni Vite ne les aident : il compile
  leurs déclarations et les exemples de leurs README, construit un jeu aux octets de la ligne de commande, et dessine une
  entité de chaque type de composant sans nommer un module. Tous les paquets portent un seul numéro, toujours le même
  (`npm run version:packages`) ; jusqu'à la 1.0.0, un correctif ne casse rien.
- **Un module fait tout d'une seule façon.** L'`index.ts` d'une partie tient son `activate` et ce qu'elle donne ; à
  côté, un fichier par sorte de contribution (`schema.ts`, `kind.ts`, `loader.ts`, `pane.ts`, `menu.ts`,
  `service.ts`…), dans un dossier par type de composant s'il y en a plusieurs. Ce qu'il enregistre s'appelle
  `<module>.<nom>`, ou l'id du module quand il n'y en a qu'un ; `label` est le nom montré, `order` le rang, le plus
  petit d'abord. Un ordre qui se voit se déclare : `order` d'un type de composant, d'un type d'asset, d'un behaviour.
  Ce dont l'app tient un seul exemplaire (three, react, lucide-react, zustand) est une `peerDependency` ; une seule
  table de `test/architecture.test.ts` dit quel dossier importe quel paquet. Une taille s'écrit par `formatBytes`, un
  compte par `formatCount`. Un test du noyau prend ses types dans `test/samples/`.
- **Un jeu n'embarque que ses modules.** Le player les tient dans une table (`apps/player/src/modules.ts`), une ligne
  chacun, dans l'ordre des racines ; chaque partie y est un import dynamique, donc un chunk, et ce qu'une partie
  runtime charge à son premier usage est un `import()`, jamais une ligne de config. Le build du player écrit
  `modules.json` en activant chaque module : ses fichiers, ses types, ce qu'il donne aux scripts. Un build le lit sans
  l'embarquer : un module part quand une scène ou un prefab du build tient un de ses types, qu'un asset d'un de ses
  types part, qu'un script écrit un de ses types entre guillemets ou lit un de ses membres sur `this`, ou qu'un module
  qui part le demande ; le rapport dit pourquoi. `build.json` les nomme (`modules`), lus avant le reste, et un module
  qui manque arrête le jeu en le nommant. Un device les a tous, comme Play (`null`). Le fichier unique d'un type
  d'asset ne part que si une scène ou un prefab du build nomme un de ses assets, ou que le profil les embarque tous.
- **Un module se mesure seul.** `modules/<id>/test/bench.ts` donne une de ses entités, combien en font sa scène au
  travail, et ce qu'il peut allouer par frame ; `test/moduleCosts.test.ts` en tient ce que la machine ne change pas —
  rien au repos, un retrait linéaire, une mémoire rendue — et le scénario 8 du harnais mesure le reste.
- **Le moteur physique tient dans un dossier.** `modules/physics/src/runtime/rapier/` est seul à importer Rapier et à le
  nommer : il prend et rend des valeurs simples. Ce qui est parti — un corps, un collider, un contrôleur — se lit comme
  rien et ne s'écrit plus. Quel corps porte un collider, qui le mène, comment il se dessine entre deux ticks et qui
  l'entend restent dehors.
- **Une fenêtre parle à l'hôte par des canaux décodés aux deux bouts.** Le contrat est dans `@three-studio/host-api` :
  des tables d'appels (`HostCalls`), d'où dérivent l'API d'une fenêtre (`StudioBridge`), les canaux (`CHANNELS`, chacun
  avec le décodeur de ses arguments et celui de sa réponse) et les handlers de l'hôte (`BridgeHandlers`, total). Le
  preload construit le client (`createStudioBridge`), qui décode chaque réponse et chaque événement avant que la fenêtre
  ne les voie ; `ipc.ts` enregistre par `serveChannels`, qui décode les arguments avant le handler. Un refus rejette
  l'appel avec le nom du canal et chaque faute à sa place (`[1].side: …`). Aucun paramètre optionnel ne traverse ; un
  payload se décode à côté de son type (dans core pour les siens), et un document reste du texte, décodé là où sont les
  registres. Un canal du noyau est une ligne de ces tables. Celui d'une fonctionnalité ou d'un module est une
  contribution : une valeur définie une fois — un id brandé préfixé par son propriétaire, les décodeurs de ses arguments et
  de sa réponse — dans la partie `host-api` de son propriétaire, et servie par sa partie backend (`serveChannel`, dans
  `BackendRegistries.channels`), que la racine du main active. Le preload la passe telle quelle sous un préfixe réservé
  qu'il ajoute lui-même, et la fenêtre la décode (`callHost`, `listenHost` pour un événement) ; ce qu'un registre décrit
  traverse en JSON et se lit avec les registres. Un handler reçoit l'hôte du backend (`BackendHost` : le projet ouvert, les
  données et les réglages de l'application, `tell` vers chaque fenêtre de l'éditeur) et la fenêtre qui demande : il lui
  pose une question, lui fait choisir un chemin ou un dossier, et lui dit un événement qu'elle est seule à entendre
  (`window.tell`). `packages/host-api` ne nomme aucune fonctionnalité. Un service
  du processus, comme le serveur de devices, est un accesseur à `WeakMap` sur cet hôte, fait au premier usage. Ce qu'un
  handler écrit dans `assets/` passe par `Project.writeAssets`, et chaque fenêtre l'apprend par un delta. Un module ajoute
  un canal sans toucher au noyau, ce que `test/probe.test.ts` vérifie.
- **Le main tient un projet ouvert, et sa racine fait son état.** Le projet ouvert (`Project`,
  `@three-studio/project`) est un par processus : `createProject` ou `openProject` le fait avec ce que l'hôte lui
  donne (`ProjectHost` : ses registres, qui prévenir d'un delta), la session le tient — ouvrir son dossier le reprend,
  un autre dossier le remplace — et la dernière fenêtre du projet le rend. Ses méthodes sont ses portes — ses scènes,
  sa base d'assets et ses bibliothèques, ses imports, ce que contient un jeu —, sa file
  est la seule à écrire `project.json`, et le disque reste la vérité ; ses sessions d'import partent avec lui, et une progression se passe à l'appel qu'elle suit. Une fenêtre ne nomme jamais
  la racine d'un projet : le main lui ouvre celui pour lequel il l'a construite, et chaque chemin qu'elle nomme se
  résout dedans. Le main est une coquille — fenêtres et dialogues, protocoles `studio-*`, données de l'application —
  qui lit le projet ouvert : `index.ts` fait la session et la table des fenêtres et les passe en
  paramètre, le main ne tient aucun état de module, ce que le ratchet compte, et `ipc.ts` n'importe pas Electron : ses
  tests tournent en Node. Ce que contient un jeu — ses scènes, ses assets et comment chacun part, ses fichiers uniques —
  se demande au projet, en parties sans chemin : `gameContents` pour ce qu'une fenêtre montre, `gameFromFiles` pour ce que
  disent ses fichiers. Qui livre le jeu nomme chaque partie, et en reçoit le `build.json`.
- **Un changement d'asset est dit par le projet, en delta, à chaque fenêtre.** Le projet ouvert tient l'index de ses
  assets en mémoire : il parcourt `assets/` une fois, puis chaque changement — une de ses méthodes, un import, ce qu'un
  nouveau parcours trouve quand une fenêtre de l'éditeur reprend le focus — passe par une seule file et donne un delta :
  les entrées ajoutées ou changées, entières, les ids partis, les documents de bibliothèque écrits, les assets à charger
  de nouveau. Ce qui écrit dans `assets/` passe par cette file. Un delta porte son numéro et va à chaque fenêtre, la
  demandeuse comprise, par ce que l'hôte donne au projet (`ProjectHost.onAssetsChanged`) ; la réponse d'un appel ne porte
  que le numéro où il a mené, que la fenêtre attend d'avoir atteint, et un manifeste entier ne passe qu'à l'ouverture.
  Une copie réduite se fait hors de la file, et un asset n'est dit qu'avec sa copie. Un fichier changé hors de l'éditeur
  se reconnaît à sa date et à sa taille : son sidecar en reprend le hash, sa copie est refaite, et l'URL d'un asset porte
  ce hash, sans quoi une page redessine l'image qu'elle tient déjà. Un asset que la fenêtre ne connaissait pas compte
  parmi ceux à charger de nouveau : ce qui a été dessiné sans lui le dessine quand il arrive. Ce qui doit savoir tout ce
  que tient le projet — ce que jouent Play et un device, ce qu'une scène nomme et ne trouve pas — attend sa première liste
  (`assets.listing`), longue des copies des gros fichiers à la première ouverture.
- **La ligne de commande construit ce que l'éditeur construit, à l'octet près.** `apps/cli` (`@three-studio/cli`, commande
  `three-studio-cli`) est une racine sans Electron : les parties core et backend, sur le même projet ouvert. Seule cette racine nomme un
  module : elle passe à `run` ce que `build` et `verify` appellent. `build`
  construit un profil dans un dossier, `check` lit tout un projet et compile ses scripts sans rien construire, `verify`
  compare un build à son `files.json`. Ce qui part dans un build ne dépend ni du chemin du projet, ni de la date, ni de
  l'ordre d'un dossier ou d'une session : ce qui s'écrit en liste est trié, ce que `modules/project-build/test/sameBytes.test.ts`
  vérifie sur un checkout sans `.studio/`. sharp, esbuild et meshoptimizer ont la même version exacte partout où un
  workspace en dépend, ce que `test/packages.test.ts` vérifie, et une version qui change les octets d'une copie
  incrémente `IMPORT_PIPELINE_VERSION`. Ce qu'on a demandé va sur stdout, ce qui se dit en chemin sur stderr ; le code de
  sortie est 0, 1 quand la réponse est non, 2 quand la commande est mal écrite. Le paquet se publie à la main avec chaque
  version : il refuse un projet d'un autre format que le sien.
- **Une fenêtre de l'éditeur tient ses services.** La racine de l'app de bureau les fait
  (`createEditorServices(registries, host, overlays)`) avant le premier rendu ; on les lit par `useServices()` en React,
  par `ctx.services` dans une commande, par le contexte d'une extension de pane et en paramètre partout ailleurs, jamais
  par un import. Chacun tient un store privé (`ReadonlyStore`), changé par ses seules méthodes et lu par un sélecteur ;
  aucun module de l'éditeur ne tient de store ni d'état, ce que le ratchet compte. Un module donne le sien par une
  définition (`defineWindowService`, dans `EditorRegistries.windowServices`), fait une fois par fenêtre après ceux du
  noyau et lu par `definition.of(services)` ; le noyau n'en connaît que le store, qu'il suit partout où il demande une
  réponse au code d'un module, et ce qu'il répond à Play avant qu'il y ait un monde (`beforePlay`) : un bundle, ou un
  refus montré à la personne. Le service d'un module qui écoute la fenêtre elle-même a un `start`, appelé une fois la
  fenêtre montée ; ce qu'il rend l'arrête. Une fenêtre tient ses documents
  (`services.documents`) : la scène et les prefabs ouverts dessus, chacun avec son contenu, son historique et sa
  sélection ; la vue d'édition et les panneaux montrent le plus profond. Une entrée d'historique peut porter des
  écritures d'autres fichiers, reprises avec elle mais jamais par-dessus un changement fait depuis. Changer de scène
  remplace le document de la scène sur place (`project.openScene`), sans rechargement : la fenêtre pose sa question,
  et le main note sa scène. `window.studio`
  n'est lu que par la racine du renderer de bureau, qui le passe au launcher et à l'éditeur (`services.host`), ce que
  `test/architecture.test.ts` vérifie avec la lecture d'un store sans sélecteur. `EditorRegistries` ne s'importe que
  d'en haut — vues, `activate`, racines — ; services, vue et commandes prennent les registres qu'ils lisent
  (`RuntimeRegistries`, `ViewportRegistries`).
- **Ce que l'éditeur offre s'enregistre.** Une commande est une définition (`defineCommand`) à l'id ouvert et brandé
  (`fixedId('command', …)`, préfixé par son module), avec son libellé, son verdict, son état (`checked`) et ses touches
  par défaut (`keys`, `macKeys`) ; l'`activate` de sa partie l'enregistre. Un menu est un id rempli par des sections
  (`menuSections` : un ordre, une condition, des commandes par id, des sous-menus, des lignes construites avec le menu) —
  ceux de la barre (`menuBar`), leurs sous-menus, les menus contextuels ; une barre d'outils, des éléments placés
  (`toolbar` : une commande par id et son icône, ou un composant). La barre de menus, les barres d'outils, la palette et
  les raccourcis se construisent depuis ces registres ; le code du noyau qui lance une commande du noyau l'importe. Un
  panneau (`panels` : son titre, son composant, sa place à côté d'autres panneaux ; son état par `usePanel()`), un outil
  de la vue (`tools` : son `activate` reçoit la vue — le gizmo, la sélection, la surface sous le pointeur, un groupe où
  dessiner, les services — et rend ce qu'il fait de l'appui, du déplacement, du relâché et de chaque frame ; ses réglages
  dans la barre d'édition ; sa touche de position), un overlay sur le jeu (`worldOverlays`, sa bascule faite par
  `overlayToggle`), un élément de la barre d'état ou de la scène (`toolbar`, places `status.*` et `stage.*`), un
  bouton *New* du panneau Project (place `project.create` : la commande qui fait l'asset dans le dossier ouvert), une
  décoration et un bouton de ligne de la Hiérarchie (`hierarchyDecorations`, `rowButtons`, demandés pour les seules lignes
  à l'écran) s'enregistrent de même. Un dialogue ne s'enregistre pas : la commande qui l'ouvre le passe entier
  (`ui.openDialog`), et la fenêtre le dessine isolé. Le code d'une contribution est isolé là où le noyau l'appelle : une erreur est dite
  une fois dans la Console, son id nommé, et un outil ou un overlay qui lève est mis de côté pour la fenêtre ; une icône
  est un composant (`Icon`), et aucune API de contribution n'expose la bibliothèque du dock. Un module ajoute chacun
  d'eux sans toucher au noyau, ce que `test/probe.test.ts` vérifie avec le module d'essai de `test/probe/`.
- **Les paquets du noyau suivent un ordre, pas une pile.** `packages/core` n'importe rien d'autre que `.` et `node:` ;
  `packages/host-api` — le contrat entre l'app de bureau et ses fenêtres — n'importe que core ; `packages/project` —
  le projet ouvert, en Node — n'importe que core et host-api, et un paquet tiers dans son seul dossier : sharp dans
  `src/images/` ; Electron ne s'importe que dans `apps/desktop` ; `packages/runtime` n'importe que core, jamais
  host-api ni l'éditeur ; `packages/ui` — le kit — n'importe aucun paquet du dépôt ; l'éditeur importe core,
  host-api, runtime et ui ; aucun paquet n'importe une app. `test/architecture.test.ts` vérifie cet ordre. Une valeur exportée par l'entrée d'un
  paquet est importée hors de lui, ce qu'il vérifie aussi ; ses types restent, qui nomment ce que prennent ses fonctions. Les
  paquets publiés portent la version de la racine, se nomment à cette version exacte et se construisent dans l'ordre
  que disent leurs manifestes (`build:packages`), ce que `test/packages.test.ts` vérifie.
- **Le kit ne connaît que ce qu'on lui donne.** `@three-studio/ui` dessine les fenêtres — dialogues, menus, popovers,
  tooltips, toasts, prompts — et n'importe que react, react-dom et lucide-react, ce que
  `test/architecture.test.ts` vérifie : ce qu'une surface montre lui arrive en props, et l'éditeur branche ses stores
  dans `shell/` (`ToastHost`, `PromptHost`). Chaque surface qui couvre la fenêtre rejoint sa pile d'overlays, une par
  fenêtre, faite par sa racine (`createOverlayStack`, `OverlayProvider`) et passée en paramètre à ce qui vit hors de
  React (`acquireViewport(registries, overlays)`, `AssetFieldActions.overlays`) — jamais un état de module. Les tokens
  et la base sont `@three-studio/ui/styles.css`, livré en source Tailwind ; tout ce qui flotte passe par `Floating`.
- `npm run typecheck && npm test` doit être au vert à chaque commit.
- **Node se prend dans `.nvmrc`.** La version par défaut de nvm sur cette machine n'est pas celle du dépôt, et sous une
  autre version `worldAllocations.test.ts` échoue (V8 n'alloue pas pareil), ce qui a déjà été pris pour une machine
  saturée. Dans Claude Code, le shell repart du profil à chaque commande : un `nvm use` lancé seul ne vaut que pour sa
  commande. Chaque commande qui lance `node`, `npm` ou `npx` commence donc par `nvm use >/dev/null &&`.

On parle et on échange en français, mais on écrit en anglais.
