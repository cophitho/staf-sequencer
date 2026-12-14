<?xml version="1.0" encoding="utf-8"?>
<!-- Test Sequencer XML report style sheet: report. A compact summary: header, verdict, failure chain and
     only the failing step results. (c) 2026 TestFlow Technologies Inc. -->
<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">
  <xsl:output method="html" encoding="utf-8" indent="yes"/>

  <xsl:template match="/">
    <html>
      <head>
        <meta charset="utf-8"/>
        <title>Test Report Summary</title>
        <style>
          body{font-family:system-ui,-apple-system,'Segoe UI',sans-serif;font-size:12px;margin:16px}
          table{border-collapse:collapse}th,td{border:1px solid #ddd;padding:3px 8px;text-align:left}
          .Passed{color:green}.Failed,.Error{color:red;font-weight:600}
          .sim{font-size:10px;border:1px solid #b7791f;color:#b7791f;border-radius:3px;padding:0 3px}
        </style>
      </head>
      <body>
        <table>
          <tr><th>Serial Number</th><th>Station</th><th>Result</th><th>Results</th><th>Seconds</th></tr>
          <xsl:for-each select="Reports/Report[@Type='UUT']">
            <tr><td><xsl:value-of select="@UUTSerialNumber"/></td><td><xsl:value-of select="@StationID"/></td>
              <td class="{@UUTResult}"><xsl:value-of select="@UUTResult"/></td><td><xsl:value-of select="@StepCount"/></td>
              <td><xsl:value-of select="@ExecutionTime"/></td></tr>
          </xsl:for-each>
        </table>
        <xsl:for-each select="Reports/Report[@Type='UUT' and @UUTResult!='Passed']">
          <h4>Failures for <xsl:value-of select="@UUTSerialNumber"/></h4>
          <table>
            <tr><th>Step</th><th>Status</th><th>Value</th><th>Low</th><th>High</th></tr>
            <xsl:for-each select=".//Prop[@Type='TEResult'][Prop[@Name='Status']/Value='Failed' or Prop[@Name='Status']/Value='Error'][not(Prop[@Name='TS']/Prop[@Name='SequenceCall'])]">
              <tr><td><xsl:value-of select="Prop[@Name='TS']/Prop[@Name='StepName']/Value"/></td>
                <td class="{Prop[@Name='Status']/Value}"><xsl:value-of select="Prop[@Name='Status']/Value"/></td>
                <td><xsl:value-of select="Prop[@Name='Numeric' or @Name='String' or @Name='PassFail']/Value"/>
                  <xsl:if test="Prop[@Name='Simulated']/Value='True'"> <span class="sim">Simulated</span></xsl:if></td>
                <td><xsl:value-of select="Prop[@Name='Limits']/Prop[@Name='Low']/Value"/></td>
                <td><xsl:value-of select="Prop[@Name='Limits']/Prop[@Name='High']/Value"/></td></tr>
            </xsl:for-each>
          </table>
        </xsl:for-each>
      </body>
    </html>
  </xsl:template>
</xsl:stylesheet>
