<?xml version="1.0" encoding="utf-8"?>
<!-- Test Sequencer XML report style sheet: expand. Every sequence in its own block with Begin and End
     Sequence lines, nested blocks for sequence calls, all result properties listed. (c) 2026 TestFlow Technologies Inc. -->
<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">
  <xsl:output method="html" encoding="utf-8" indent="yes"/>

  <xsl:template match="/">
    <html>
      <head>
        <meta charset="utf-8"/>
        <title>Test Report</title>
        <style>
          body{font-family:system-ui,-apple-system,'Segoe UI',sans-serif;font-size:12px;margin:16px}
          .seq{margin-left:20px;border-left:2px solid #ddd;padding-left:8px}
          .step{margin:4px 0}.name{font-weight:600}
          .Passed{color:green}.Failed,.Error{color:red;font-weight:600}.Skipped,.Terminated{color:darkorange}
          .sim{font-size:10px;border:1px solid #b7791f;color:#b7791f;border-radius:3px;padding:0 3px}
          .prop{color:#444;margin-left:16px}
        </style>
      </head>
      <body>
        <xsl:for-each select="Reports/Report[@Type='UUT']">
          <h3><xsl:value-of select="@Title"/>: <xsl:value-of select="@UUTSerialNumber"/>
            (<span class="{@UUTResult}"><xsl:value-of select="@UUTResult"/></span>)</h3>
          <xsl:apply-templates select="Prop[@Name='MainSequenceResults']"/>
          <hr/>
        </xsl:for-each>
      </body>
    </html>
  </xsl:template>

  <xsl:template match="Prop[@Type='TEResult']">
    <div class="step">
      <a name="{@ID}"/>
      <span class="name"><xsl:value-of select="Prop[@Name='TS']/Prop[@Name='StepName']/Value"/></span>:
      <span class="{Prop[@Name='Status']/Value}"><xsl:value-of select="Prop[@Name='Status']/Value"/></span>
      <xsl:if test="Prop[@Name='Simulated']/Value='True'"> <span class="sim">Simulated</span></xsl:if>
      <xsl:for-each select="Prop[@Name!='TS' and @Name!='Status' and @Name!='Simulated' and @Name!='Error' and Value]">
        <div class="prop"><xsl:value-of select="@Name"/>: <xsl:value-of select="Value"/></div>
      </xsl:for-each>
      <xsl:for-each select="Prop[@Name='Limits']/Prop">
        <div class="prop">Limits.<xsl:value-of select="@Name"/>: <xsl:value-of select="Value"/></div>
      </xsl:for-each>
      <xsl:if test="Prop[@Name='Error']/Prop[@Name='Occurred']/Value='True'">
        <div class="prop Error">Error: <xsl:value-of select="Prop[@Name='Error']/Prop[@Name='Msg']/Value"/></div>
      </xsl:if>
      <xsl:if test="Prop[@Name='TS']/Prop[@Name='SequenceCall']">
        <div class="seq">
          <div>Begin Sequence: <xsl:value-of select="Prop[@Name='TS']/Prop[@Name='SequenceCall']/Prop[@Name='Sequence']/Value"/></div>
          <xsl:apply-templates select="Prop[@Name='TS']/Prop[@Name='SequenceCall']/Prop[@Name='ResultList']/Value/Prop[@Type='TEResult']"/>
          <div>End Sequence: <xsl:value-of select="Prop[@Name='TS']/Prop[@Name='SequenceCall']/Prop[@Name='Sequence']/Value"/></div>
        </div>
      </xsl:if>
    </div>
  </xsl:template>
</xsl:stylesheet>
