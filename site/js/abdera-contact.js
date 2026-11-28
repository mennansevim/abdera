// Static site has no backend: the contact form only composes a WhatsApp message;
// nothing is sent to our servers. Kept in a file (not inline) for the site's CSP.
document.getElementById('abdera-contact-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var f = e.target;
    var text = 'Merhaba, ben ' + f.name.value.trim() + '.';
    if (f.course.value.trim()) text += '\nİlgilendiğim kurs: ' + f.course.value.trim();
    text += '\n' + f.message.value.trim();
    window.open('https://wa.me/905537852536?text=' + encodeURIComponent(text), '_blank', 'noopener');
});
