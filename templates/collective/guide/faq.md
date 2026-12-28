# FAQ

> Ébauche du 2026-10-01, à relire par Nicolas avant de figer.
> Générique et public : copiée à la racine de chaque pod collectif
> (`guide/faq.md`), lisible sans compte.

**Que se passe-t-il quand je dépose un fichier dans mon dossier partagé ?**
Il est publié au collectif, sans rien envoyer de votre côté. L'agent commun
passe sur votre dossier à intervalle régulier (toutes les quelques minutes).
Au passage suivant, il en fait un instantané daté et, si le collectif a un
salon, y poste un message qui vous nomme avec le nom du fichier, jamais son
contenu. Un fichier redéposé à l'identique ne donne ni instantané ni
message : l'agent compare le contenu, pas la date. À terme, l'agent le
confronte aux principes, puis l'ajoute au graphe que tous les membres
interrogent.

**À quoi sert l'annonce dans la boîte du collectif (`inbox/`) ?**
Elle dit une seule fois au collectif : « suivez ce dossier ». Le backoffice
l'envoie quand vous partagez le dossier, pas à chaque fichier. La boîte du
collectif contient donc une annonce par dossier partagé, pas une par
fichier. Les fichiers ajoutés ensuite sont trouvés par le passage régulier.

**Puis-je retirer ce que j'ai partagé ?**
Vous pouvez couper l'accès pour la suite à tout moment. Ce qui a déjà été
tiré reste au collectif : comme le dentifrice, ce qui est sorti du tube n'y
retourne pas. Ne déposez donc que ce que vous avez décidé de publier.

**Qui lit mon dossier partagé ?**
Côté collectif, son agent commun, et lui seul. Il ne lit un fichier que s'il
a changé, et n'écrit rien sur votre pod. Sa trace est la provenance de
chaque instantané, sur le pod du collectif. Un journal des accès tenu par le
fournisseur, consultable depuis votre compte, est prévu mais pas encore
disponible.

**Mon document a reçu un 🟧 ou un 🟥. Ai-je fait une erreur ?**
Non. Ce n'est ni un avertissement ni une sanction ; ce n'est pas un carton
jaune qui mènerait au rouge. C'est un signal stigmergique posé sur le
document : une tension ou une opportunité au regard des principes. Quand
plusieurs signaux se répètent sur un même sujet, cela indique son importance
pour le collectif et pèse sur la façon de le transmettre. Cela ne dit rien
de vous.

**Mon document n'apparaît pas dans le graphe.**
Plusieurs causes possibles :
- le passage suivant n'a pas encore eu lieu ;
- le fichier est binaire (PDF, image…) et attend un traitement ultérieur ;
- votre dossier n'a pas encore été partagé et annoncé au collectif.

**Mon agent me dit « not on the roster ».**
Votre adhésion n'est pas encore acceptée, ou votre agent n'a pas encore reçu
l'accès. L'admin du collectif peut vous renseigner.

**Je voudrais changer une procédure ou un principe.**
Déposez une proposition : le contexte, une synthèse, les options, les risques
et comment les atténuer. Un principe ou une procédure touche tout le
collectif. Le changement passe donc par la cérémonie la plus forte, une
délibération entre membres (voir le glossaire).

**Je suis membre de plusieurs collectifs.**
Vous avez un dossier partagé par collectif, que vous choisissez dans le
backoffice ; votre pod le note dans `settings/collectives.ttl`. Votre
profil déclare vos adhésions, et votre agent s'en sert pour ne jamais mélanger les
contributions.

**À quoi servent `inbox/`, `depots/`, `confrontations/`, `chantiers/` et `public/` ?**
- `inbox/` : les messages entrants (adhésions, annonces) ;
- `depots/` : les instantanés datés des contributions ;
- `confrontations/` : la lecture qu'en fait l'agent commun ;
- `chantiers/` : le travail en cours de délibération ;
- `public/` : ce qui a passé la porte de publication.

**Comment s'ouvre un chantier ?**
C'est lui-même un sujet en délibération. Les critères envisagés sont
l'impact, les risques, la durée, l'effort, le coût et les compétences
nécessaires.
