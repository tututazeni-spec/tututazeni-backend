import { TEMPLATE_VARIABLES } from '../adm.constants';
import {
  escapeHtml,
  extractVariables,
  renderTemplate,
  sanitizeHtml,
  unknownVariables,
} from './template-render';

describe('template-render', () => {
  it('extrai variáveis e acusa as não permitidas', () => {
    const body = 'Olá {{user.fullName}}, {{ company.name }} e {{user.password}}';
    expect(extractVariables(body)).toEqual(['user.fullName', 'company.name', 'user.password']);
    expect(unknownVariables(body, TEMPLATE_VARIABLES)).toEqual(['user.password']);
  });

  it('renderiza com valores escapados e ignora variáveis desconhecidas', () => {
    const out = renderTemplate(
      '<p>{{user.fullName}} {{x.y}}</p>',
      { 'user.fullName': '<b>Ana</b>' },
      TEMPLATE_VARIABLES,
    );
    expect(out).toBe('<p>&lt;b&gt;Ana&lt;/b&gt; </p>');
    expect(escapeHtml(`"'&`)).toBe('&quot;&#39;&amp;');
  });

  it('remove scripts, atributos on* e javascript:', () => {
    const dirty =
      '<p onclick="x()">oi</p><script>alert(1)</script><a href="javascript:alert(1)">l</a><img src="//evil/x.png" onerror="y()"><iframe src="a"></iframe>';
    const clean = sanitizeHtml(dirty);
    expect(clean).not.toMatch(/script|onclick|onerror|javascript:|iframe|\/\/evil/i);
    expect(clean).toContain('<p>oi</p>');
  });

  it('mantém ligações seguras e variáveis em href', () => {
    expect(sanitizeHtml('<a href="https://x.ao/a">a</a>')).toContain('href="https://x.ao/a"');
    expect(sanitizeHtml('<a href="{{certificate.verifyUrl}}">v</a>')).toContain(
      'href="{{certificate.verifyUrl}}"',
    );
    expect(sanitizeHtml('<div style="x:y">t</div>')).toBe('<div>t</div>');
  });
});
